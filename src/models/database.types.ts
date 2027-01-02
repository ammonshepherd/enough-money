// Generated from the dev Supabase project schema (only the Database type is
// kept). Do not edit by hand: regenerate after each migration with the
// Supabase MCP generate_typescript_types tool or
// `npx supabase gen types typescript --project-id lkaurrcarzzkbqdwqfge`.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      account_statements: {
        Row: {
          account_id: string
          balance: number
          created_at: string
          created_by: string | null
          end_date: string
          household_id: string
          id: string
        }
        Insert: {
          account_id: string
          balance: number
          created_at?: string
          created_by?: string | null
          end_date: string
          household_id: string
          id?: string
        }
        Update: {
          account_id?: string
          balance?: number
          created_at?: string
          created_by?: string | null
          end_date?: string
          household_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_statements_household_id_account_id_fkey"
            columns: ["household_id", "account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "account_statements_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          closed_at: string | null
          created_at: string
          household_id: string
          id: string
          import_format: Json | null
          name: string
          on_budget: boolean
          opening_balance: number
          opening_date: string
          type: string
        }
        Insert: {
          closed_at?: string | null
          created_at?: string
          household_id: string
          id?: string
          import_format?: Json | null
          name: string
          on_budget?: boolean
          opening_balance?: number
          opening_date?: string
          type?: string
        }
        Update: {
          closed_at?: string | null
          created_at?: string
          household_id?: string
          id?: string
          import_format?: Json | null
          name?: string
          on_budget?: boolean
          opening_balance?: number
          opening_date?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounts_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          card_account_id: string | null
          created_at: string
          due_day: number | null
          due_day2: number | null
          due_every: number | null
          due_on: string | null
          due_repeat: string | null
          group_id: string
          household_id: string
          id: string
          name: string
          position: number
        }
        Insert: {
          card_account_id?: string | null
          created_at?: string
          due_day?: number | null
          due_day2?: number | null
          due_every?: number | null
          due_on?: string | null
          due_repeat?: string | null
          group_id: string
          household_id: string
          id?: string
          name: string
          position?: number
        }
        Update: {
          card_account_id?: string | null
          created_at?: string
          due_day?: number | null
          due_day2?: number | null
          due_every?: number | null
          due_on?: string | null
          due_repeat?: string | null
          group_id?: string
          household_id?: string
          id?: string
          name?: string
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "categories_card_account_fkey"
            columns: ["household_id", "card_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "categories_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "categories_household_id_group_id_fkey"
            columns: ["household_id", "group_id"]
            isOneToOne: false
            referencedRelation: "category_groups"
            referencedColumns: ["household_id", "id"]
          },
        ]
      }
      category_groups: {
        Row: {
          created_at: string
          household_id: string
          id: string
          name: string
          position: number
        }
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          name: string
          position?: number
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          name?: string
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "category_groups_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      category_months: {
        Row: {
          assigned: number
          category_id: string
          household_id: string
          month: string
          planned: number
          released: number
        }
        Insert: {
          assigned?: number
          category_id: string
          household_id: string
          month: string
          planned?: number
          released?: number
        }
        Update: {
          assigned?: number
          category_id?: string
          household_id?: string
          month?: string
          planned?: number
          released?: number
        }
        Relationships: [
          {
            foreignKeyName: "category_months_household_id_category_id_fkey"
            columns: ["household_id", "category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["household_id", "id"]
          },
        ]
      }
      envelope_goals: {
        Row: {
          amount: number
          archived_at: string | null
          category_id: string
          created_at: string
          goal_date: string | null
          household_id: string
          id: string
          kind: string
          repeat_months: number | null
        }
        Insert: {
          amount: number
          archived_at?: string | null
          category_id: string
          created_at?: string
          goal_date?: string | null
          household_id: string
          id?: string
          kind?: string
          repeat_months?: number | null
        }
        Update: {
          amount?: number
          archived_at?: string | null
          category_id?: string
          created_at?: string
          goal_date?: string | null
          household_id?: string
          id?: string
          kind?: string
          repeat_months?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "envelope_goals_household_id_category_id_fkey"
            columns: ["household_id", "category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "envelope_goals_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_invites: {
        Row: {
          created_at: string
          email: string
          household_id: string
          id: string
          invited_by: string | null
        }
        Insert: {
          created_at?: string
          email: string
          household_id: string
          id?: string
          invited_by?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          household_id?: string
          id?: string
          invited_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "household_invites_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      household_members: {
        Row: {
          household_id: string
          role: string
          user_id: string
        }
        Insert: {
          household_id: string
          role?: string
          user_id: string
        }
        Update: {
          household_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      households: {
        Row: {
          created_at: string
          id: string
          name: string
          setup_step: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          setup_step?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          setup_step?: string
        }
        Relationships: []
      }
      income_rules: {
        Row: {
          account_id: string | null
          created_at: string
          household_id: string
          id: string
          pattern: string
        }
        Insert: {
          account_id?: string | null
          created_at?: string
          household_id: string
          id?: string
          pattern: string
        }
        Update: {
          account_id?: string | null
          created_at?: string
          household_id?: string
          id?: string
          pattern?: string
        }
        Relationships: [
          {
            foreignKeyName: "income_rules_household_id_account_id_fkey"
            columns: ["household_id", "account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "income_rules_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      month_plans: {
        Row: {
          created_at: string
          expected_income: number
          household_id: string
          month: string
        }
        Insert: {
          created_at?: string
          expected_income: number
          household_id: string
          month: string
        }
        Update: {
          created_at?: string
          expected_income?: number
          household_id?: string
          month?: string
        }
        Relationships: [
          {
            foreignKeyName: "month_plans_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      payees: {
        Row: {
          created_at: string
          household_id: string
          id: string
          name: string
        }
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "payees_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          color: string
          created_at: string
          household_id: string
          id: string
          name: string
        }
        Insert: {
          color?: string
          created_at?: string
          household_id: string
          id?: string
          name: string
        }
        Update: {
          color?: string
          created_at?: string
          household_id?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_allocations: {
        Row: {
          amount: number
          category_id: string
          household_id: string
          id: string
          transaction_id: string
        }
        Insert: {
          amount: number
          category_id: string
          household_id: string
          id?: string
          transaction_id: string
        }
        Update: {
          amount?: number
          category_id?: string
          household_id?: string
          id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_allocations_household_id_category_id_fkey"
            columns: ["household_id", "category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "transaction_allocations_household_id_transaction_id_fkey"
            columns: ["household_id", "transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["household_id", "id"]
          },
        ]
      }
      transaction_tags: {
        Row: {
          household_id: string
          tag_id: string
          transaction_id: string
        }
        Insert: {
          household_id: string
          tag_id: string
          transaction_id: string
        }
        Update: {
          household_id?: string
          tag_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_tags_household_id_tag_id_fkey"
            columns: ["household_id", "tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "transaction_tags_household_id_transaction_id_fkey"
            columns: ["household_id", "transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["household_id", "id"]
          },
        ]
      }
      transactions: {
        Row: {
          account_id: string
          amount: number
          created_at: string
          date: string
          household_id: string
          id: string
          import_key: string | null
          is_income: boolean
          is_transfer: boolean
          memo: string
          on_card_debt: boolean
          payee: string
          reconciled: boolean
          source: string
          transfer_id: string | null
          voided: boolean
        }
        Insert: {
          account_id: string
          amount: number
          created_at?: string
          date: string
          household_id: string
          id?: string
          import_key?: string | null
          is_income?: boolean
          is_transfer?: boolean
          memo?: string
          on_card_debt?: boolean
          payee?: string
          reconciled?: boolean
          source?: string
          transfer_id?: string | null
          voided?: boolean
        }
        Update: {
          account_id?: string
          amount?: number
          created_at?: string
          date?: string
          household_id?: string
          id?: string
          import_key?: string | null
          is_income?: boolean
          is_transfer?: boolean
          memo?: string
          on_card_debt?: boolean
          payee?: string
          reconciled?: boolean
          source?: string
          transfer_id?: string | null
          voided?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "transactions_household_id_account_id_fkey"
            columns: ["household_id", "account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["household_id", "id"]
          },
          {
            foreignKeyName: "transactions_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_household_invite: {
        Args: { p_invite_id: string }
        Returns: string
      }
      adjust_category_month: {
        Args: {
          p_assigned_delta?: number
          p_category_id: string
          p_month: string
          p_released_delta?: number
        }
        Returns: undefined
      }
      cancel_household_invite: {
        Args: { p_invite_id: string }
        Returns: undefined
      }
      create_budget: {
        Args: {
          p_backup?: Json
          p_name: string
          p_people_of?: string
          p_to_assign?: boolean
        }
        Returns: string
      }
      create_household: { Args: { p_name: string }; Returns: string }
      decline_household_invite: {
        Args: { p_invite_id: string }
        Returns: undefined
      }
      delete_account_data: {
        Args: { p_choices: Json; p_user_id: string }
        Returns: undefined
      }
      delete_budget: { Args: { p_household_id: string }; Returns: undefined }
      delete_transaction: { Args: { p_id: string }; Returns: undefined }
      delete_transactions: { Args: { p_ids: string[] }; Returns: number }
      deleted_households_to_purge: {
        Args: never
        Returns: {
          deleted_at: string
          household_id: string
          name_shared: boolean
        }[]
      }
      export_backup: { Args: { p_household_id: string }; Returns: Json }
      finish_statement: {
        Args: {
          p_account_id: string
          p_balance: number
          p_end_date: string
          p_ids: string[]
        }
        Returns: string
      }
      forget_deleted_household: {
        Args: { p_household_id: string }
        Returns: undefined
      }
      household_people: {
        Args: { p_household_id: string }
        Returns: {
          email: string
          role: string
          user_id: string
        }[]
      }
      import_envelope_plan: {
        Args: { p_household_id: string; p_month: string; p_rows: Json }
        Returns: undefined
      }
      import_transactions: {
        Args: { p_account_id: string; p_format: Json; p_rows: Json }
        Returns: number
      }
      invite_household_member: {
        Args: { p_email: string; p_household_id: string }
        Returns: string
      }
      leave_household: { Args: { p_household_id: string }; Returns: undefined }
      mark_income: { Args: { p_ids: string[] }; Returns: number }
      merge_payees: {
        Args: { p_ids: string[]; p_name: string }
        Returns: string
      }
      merge_transactions: { Args: { p_ids: string[] }; Returns: string }
      move_between_envelopes: {
        Args: {
          p_amount: number
          p_from_category_id: string
          p_month: string
          p_to_category_id: string
        }
        Returns: undefined
      }
      move_transactions: {
        Args: { p_account_id: string; p_ids: string[] }
        Returns: number
      }
      my_household_invites: {
        Args: never
        Returns: {
          created_at: string
          household_name: string
          id: string
          invited_by_email: string
        }[]
      }
      nightly_backup_export: {
        Args: { p_secret: string }
        Returns: {
          backup: Json
          household_id: string
        }[]
      }
      redate_transactions: {
        Args: { p_date: string; p_ids: string[] }
        Returns: number
      }
      remove_household_member: {
        Args: { p_household_id: string; p_user_id: string }
        Returns: undefined
      }
      rename_payee: { Args: { p_id: string; p_name: string }; Returns: string }
      reorder_categories: {
        Args: { p_category_ids: string[]; p_group_id: string }
        Returns: undefined
      }
      reorder_category_groups: {
        Args: { p_group_ids: string[]; p_household_id: string }
        Returns: undefined
      }
      remove_setup_account: {
        Args: { p_account_id: string }
        Returns: undefined
      }
      restore_backup: {
        Args: { p_backup: Json; p_household_id: string }
        Returns: undefined
      }
      save_transaction: {
        Args: {
          p_account_id: string
          p_allocations?: Json
          p_amount: number
          p_date: string
          p_id: string
          p_is_income?: boolean
          p_is_transfer: boolean
          p_memo: string
          p_on_card_debt?: boolean
          p_payee: string
          p_reconciled?: boolean
          p_tag_ids?: string[]
        }
        Returns: string
      }
      save_transfer: {
        Args: { p_legs: Json; p_transfer_id: string }
        Returns: string
      }
      set_reconciled: {
        Args: { p_ids: string[]; p_reconciled: boolean }
        Returns: number
      }
      set_transactions_envelope: {
        Args: { p_envelope_id: string; p_ids: string[] }
        Returns: number
      }
      set_transactions_payee: {
        Args: { p_ids: string[]; p_payee: string }
        Returns: number
      }
      tag_transactions: {
        Args: { p_ids: string[]; p_on: boolean; p_tag_id: string }
        Returns: number
      }
      undo_statement: { Args: { p_id: string }; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

