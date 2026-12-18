import { supabase } from '../lib/supabase';
import type { Income, CategoryRule } from './types';
import { persistManualRules, persistAutomaticRules, renameRuleCategories } from './categoryRuleStore';
import { guardSampleWrites } from '../lib/sampleMode';

const rawSupabaseApi = {
  // ─── Incomes ──────────────────────────────────────────────────────────

  getIncomes: async (userId: string): Promise<Income[]> => {
    const { data, error } = await supabase
      .from('incomes')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  addIncome: async (income: {
    user_id: string;
    description: string;
    amount: number;
    income_type: string;
    recurring: string;
  }): Promise<Income> => {
    const { data, error } = await supabase
      .from('incomes')
      .insert(income)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  deleteIncome: async (id: string): Promise<void> => {
    const { error } = await supabase.from('incomes').delete().eq('id', id);
    if (error) throw error;
  },

  deleteAllIncomes: async (userId: string): Promise<void> => {
    const { error } = await supabase.from('incomes').delete().eq('user_id', userId);
    if (error) throw error;
  },

  // ─── User Settings ────────────────────────────────────────────────────

  getUserSettings: async (userId: string) => {
    const { data } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', userId)
      .single();
    return data;
  },

  updateUserSettings: async (userId: string, settings: { theme?: string }) => {
    const { error } = await supabase
      .from('user_settings')
      .upsert({ user_id: userId, ...settings });
    if (error) throw error;
  },

  // ─── Transaction Persistence ──────────────────────────────────────────

  saveTransactions: async (userId: string, transactions: unknown[]): Promise<void> => {
    // Insert first so a transient database error can never erase the user's
    // last good snapshot. Once durable, prune older snapshots best-effort.
    const { error } = await supabase
      .from('saved_transactions')
      .insert({ user_id: userId, data: transactions });
    if (error) throw error;

    const { data: snapshots, error: listError } = await supabase
      .from('saved_transactions')
      .select('id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    const staleIds = snapshots?.slice(1).map((row) => row.id) ?? [];
    if (!listError && staleIds.length) {
      const { error: cleanupError } = await supabase
        .from('saved_transactions')
        .delete()
        .eq('user_id', userId)
        .in('id', staleIds);
      if (cleanupError) console.warn('Old transaction snapshots could not be pruned:', cleanupError.message);
    } else if (listError) {
      console.warn('Old transaction snapshots could not be listed:', listError.message);
    }
  },

  /** Server timestamp of the newest saved snapshot (null when none). */
  getLatestSnapshotAt: async (userId: string): Promise<string | null> => {
    const { data, error } = await supabase
      .from('saved_transactions')
      .select('created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    return (data[0].created_at as string) ?? null;
  },

  /**
   * The newest saved snapshot as ONE read: the rows together with the
   * created_at of the very copy they came from. A caller recording "which
   * snapshot have I seen" must take the timestamp from here — a separate
   * getLatestSnapshotAt read can straddle a fresh insert and end up
   * describing a newer copy than the payload, which would poison the
   * seen-marker (the session would look current while serving older rows).
   */
  getLatestSnapshot: async (
    userId: string,
  ): Promise<{ transactions: unknown[] | null; createdAt: string | null }> => {
    const { data, error } = await supabase
      .from('saved_transactions')
      .select('data, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return { transactions: null, createdAt: null };
    const createdAt = (data[0].created_at as string) ?? null;

    // New format: single row whose data is already a full array
    if (Array.isArray(data[0].data)) {
      return { transactions: data[0].data as unknown[], createdAt };
    }

    // Old format: one row per transaction. Fetch all rows only for this legacy
    // shape; modern snapshots stay on the bounded one-row fast path above.
    const { data: legacyRows, error: legacyError } = await supabase
      .from('saved_transactions')
      .select('data')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (legacyError || !legacyRows) return { transactions: null, createdAt };
    const transactions = legacyRows.map(row => {
      const d = row.data;
      if (typeof d === 'string') {
        try { return JSON.parse(d); } catch { return null; }
      }
      return d;
    }).filter(Boolean);

    return { transactions: transactions.length > 0 ? transactions : null, createdAt };
  },

  getLatestTransactions: async (userId: string): Promise<unknown[] | null> => {
    return (await supabaseApi.getLatestSnapshot(userId)).transactions;
  },

  // ─── Category Rules (user-edited categories) ──────────────────────────

  /**
   * Load every merchant→category override the user has saved. Applied
   * server-side on /restore-session so they win over the keyword/AI
   * categorizer.
   */
  getCategoryRules: async (
    userId: string,
  ): Promise<CategoryRule[]> => {
    const { data, error } = await supabase
      .from('user_category_rules')
      .select('merchant, category, subcategory, source, updated_at')
      .eq('user_id', userId);
    if (error) {
      if (!['42703', 'PGRST204'].includes(error.code)) throw error;
      // Read older schemas without inventing manual provenance.
      const { data: legacy, error: legacyErr } = await supabase
        .from('user_category_rules')
        .select('merchant, category, subcategory, updated_at')
        .eq('user_id', userId);
      if (legacyErr) {
        // Table may not exist yet on older deployments — degrade gracefully.
        throw legacyErr;
      }
      return [...(legacy || []), ...await supabaseApi.getIdentifiedMerchantRules(userId)];
    }
    return [...(data || []), ...await supabaseApi.getIdentifiedMerchantRules(userId)];
  },

  getIdentifiedMerchantRules: async (userId: string): Promise<CategoryRule[]> => {
    const { data, error } = await supabase.from('merchant_identifications')
      .select('merchant,result,updated_at').eq('user_id', userId).eq('state', 'resolved');
    if (error) throw error;
    return (data || []).filter(row => row.result?.category && row.result?.confidence >= 0.9)
      .map(row => ({ merchant: row.merchant, category: row.result.category,
        subcategory: row.result.subcategory || '', source: 'ai' as const, updated_at: row.updated_at }));
  },

  /**
   * Upsert one rule. Called when the user manually changes a transaction's
   * category in the dashboard.
   */
  upsertCategoryRule: async (userId: string, merchant: string, category: string): Promise<void> => {
    await persistManualRules(supabase, userId, [{ merchant, category }]);
  },

  upsertCategoryRules: async (userId: string, rules: CategoryRule[]): Promise<void> => {
    await persistManualRules(supabase, userId, rules);
  },

  upsertCategorySubrule: async (
    userId: string, merchant: string, category: string, subcategory: string,
  ): Promise<void> => {
    await persistManualRules(supabase, userId, [{ merchant, category, subcategory }]);
  },

  upsertAutomaticCategoryRules: async (userId: string, rules: CategoryRule[]): Promise<void> => {
    await persistAutomaticRules(supabase, userId, rules);
  },

  /**
   * Rename the category on existing rules IN PLACE so each merchant's manual
   * subcategory rule survives a category rename (upsert would null it).
   */
  renameCategoryRules: async (userId: string, merchants: string[], newCategory: string): Promise<void> => {
    await renameRuleCategories(supabase, userId, merchants, newCategory);
  },

  /** Re-point every single-transaction pin from an old category name to the
   *  new one, preserving each pin's subcategory. Used by category rename so
   *  pinned rows don't resurrect the old category on the next restore. */
  renameTransactionOverrideCategory: async (userId: string, oldCategory: string, newCategory: string): Promise<void> => {
    const { error } = await supabase
      .from('transaction_overrides')
      .update({ category: newCategory, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('category', oldCategory);
    if (error) throw error;
  },

  /** Rename a custom category row (user_categories) so the old name stops
   *  being offered and the new one stays valid on restores. */
  renameUserCategory: async (userId: string, oldName: string, newName: string): Promise<void> => {
    const { error } = await supabase
      .from('user_categories')
      .update({ name: newName })
      .eq('user_id', userId)
      .eq('name', oldName);
    if (error) throw error;
  },

  deleteCategoryRule: async (userId: string, merchant: string): Promise<void> => {
    const { error } = await supabase
      .from('user_category_rules')
      .delete()
      .eq('user_id', userId)
      .eq('merchant', merchant);
    if (error) throw error;
  },

  /**
   * Delete several rules at once. Used by the login-time hygiene pass to purge
   * junk rules (e.g. category 'אחר' persisted by early AI runs) so they stop
   * overriding the real categorizer everywhere — including bank-sync.
   */
  deleteCategoryRules: async (userId: string, merchants: string[]): Promise<void> => {
    if (!merchants.length) return;
    const { error } = await supabase
      .from('user_category_rules')
      .delete()
      .eq('user_id', userId)
      .in('merchant', merchants);
    if (error) throw error;
  },

  // ─── User-created categories (the dynamic taxonomy) ───────────────────

  /**
   * Categories the user (or the AI, on their behalf) created beyond the
   * built-in tree. Passed to /restore-session so restores treat them as
   * valid instead of resetting their rows to שונות.
   */
  getUserCategories: async (
    userId: string,
  ): Promise<{ name: string; icon?: string | null }[]> => {
    const { data, error } = await supabase
      .from('user_categories')
      .select('name, icon')
      .eq('user_id', userId);
    if (error) {
      // Table may not exist yet (migration not run) — degrade gracefully.
      console.warn('getUserCategories failed:', error.message);
      return [];
    }
    return data || [];
  },

  upsertUserCategory: async (
    userId: string,
    name: string,
    icon: string | null = null,
  ): Promise<void> => {
    if (!name?.trim()) return;
    const { error } = await supabase
      .from('user_categories')
      .upsert(
        { user_id: userId, name: name.trim(), icon: icon || null },
        { onConflict: 'user_id,name' },
      );
    if (error) throw error;
  },

  deleteUserCategory: async (userId: string, name: string): Promise<void> => {
    const { error } = await supabase
      .from('user_categories')
      .delete()
      .eq('user_id', userId)
      .eq('name', name);
    if (error) throw error;
  },

  // ─── Single-Transaction Overrides ("אל תשנה עסקאות דומות") ────────────

  /**
   * Load every single-transaction pin. Passed to /restore-session where they
   * are applied LAST — beating the catalog, merchant rules and the AI — so a
   * transaction pinned to a category stays there forever, alone.
   */
  getTransactionOverrides: async (
    userId: string,
  ): Promise<{ txn_key: string; category: string; subcategory?: string | null }[]> => {
    const { data, error } = await supabase
      .from('transaction_overrides')
      .select('txn_key, category, subcategory')
      .eq('user_id', userId);
    if (error) {
      // Table may not exist yet (migration not run) — degrade gracefully.
      console.warn('getTransactionOverrides failed:', error.message);
      return [];
    }
    return data || [];
  },

  upsertTransactionOverride: async (
    userId: string,
    txnKey: string,
    category: string,
    subcategory: string | null,
  ): Promise<void> => {
    if (!txnKey || !category) return;
    const { error } = await supabase
      .from('transaction_overrides')
      .upsert(
        {
          user_id: userId,
          txn_key: txnKey,
          category,
          subcategory: subcategory || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,txn_key' },
      );
    if (error) throw error;
  },

  deleteTransactionOverride: async (userId: string, txnKey: string): Promise<void> => {
    if (!txnKey) return;
    const { error } = await supabase
      .from('transaction_overrides')
      .delete()
      .eq('user_id', userId)
      .eq('txn_key', txnKey);
    if (error) throw error;
  },

  // ─── Per-transaction notes (הערות) ────────────────────────────────────

  getTransactionNotes: async (
    userId: string,
  ): Promise<{ txn_key: string; note: string }[]> => {
    const { data, error } = await supabase
      .from('transaction_notes')
      .select('txn_key, note')
      .eq('user_id', userId);
    if (error) {
      // Table may not exist yet (migration not run) — degrade gracefully.
      console.warn('getTransactionNotes failed:', error.message);
      return [];
    }
    return data || [];
  },

  upsertTransactionNote: async (
    userId: string,
    txnKey: string,
    note: string,
  ): Promise<void> => {
    if (!txnKey || !note?.trim()) return;
    const { error } = await supabase
      .from('transaction_notes')
      .upsert(
        { user_id: userId, txn_key: txnKey, note: note.trim(), updated_at: new Date().toISOString() },
        { onConflict: 'user_id,txn_key' },
      );
    if (error) throw error;
  },

  deleteTransactionNote: async (userId: string, txnKey: string): Promise<void> => {
    if (!txnKey) return;
    const { error } = await supabase
      .from('transaction_notes')
      .delete()
      .eq('user_id', userId)
      .eq('txn_key', txnKey);
    if (error) throw error;
  },

  // ─── Data Management ──────────────────────────────────────────────────

  deleteAllTransactions: async (userId: string): Promise<void> => {
    const { error } = await supabase
      .from('saved_transactions')
      .delete()
      .eq('user_id', userId);
    if (error) throw error;
  },

  getStorageInfo: async (userId: string) => {
    const [transactions, incomes, uploads] = await Promise.all([
      supabase
        .from('saved_transactions')
        .select('id', { count: 'exact' })
        .eq('user_id', userId),
      supabase
        .from('incomes')
        .select('id', { count: 'exact' })
        .eq('user_id', userId),
      supabase
        .from('upload_history')
        .select('*')
        .eq('user_id', userId)
        .order('uploaded_at', { ascending: false }),
    ]);
    return {
      transactionSets: transactions.count || 0,
      incomeCount: incomes.count || 0,
      uploads: uploads.data || [],
    };
  },
};

// While the in-memory sample session is on screen, every write is a no-op so
// demo data can never reach the signed-in user's saved data.
export const supabaseApi = guardSampleWrites(rawSupabaseApi);
