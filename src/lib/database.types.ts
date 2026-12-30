export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1";
  };
  public: {
    Tables: {
      app_config: {
        Row: {
          dispatch_cursor: Json | null;
          domain_counts: NonNullable<Json>;
          id: number;
          last_cron_at: string;
          updated_at: string;
          workable_blocked: Json | null;
          workable_budget: Json | null;
        };
        ComputedFields: never;
        Insert: {
          dispatch_cursor?: Json | null;
          domain_counts?: NonNullable<Json>;
          id?: number;
          last_cron_at?: string;
          updated_at?: string;
          workable_blocked?: Json | null;
          workable_budget?: Json | null;
        };
        Update: {
          dispatch_cursor?: Json | null;
          domain_counts?: NonNullable<Json>;
          id?: number;
          last_cron_at?: string;
          updated_at?: string;
          workable_blocked?: Json | null;
          workable_budget?: Json | null;
        };
        Relationships: [];
      };
      ats_companies: {
        Row: {
          ats: string;
          city: string | null;
          country: string;
          country_flag: string;
          created_at: string;
          id: string;
          is_active: boolean;
          is_featured: boolean;
          name: string;
          pipeline_global: boolean;
          pipeline_local: boolean;
          pipeline_visa: boolean;
          slug: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          ats: string;
          city?: string | null;
          country: string;
          country_flag: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          is_featured?: boolean;
          name: string;
          pipeline_global?: boolean;
          pipeline_local?: boolean;
          pipeline_visa?: boolean;
          slug: string;
          updated_at?: string;
        };
        Update: {
          ats?: string;
          city?: string | null;
          country?: string;
          country_flag?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          is_featured?: boolean;
          name?: string;
          pipeline_global?: boolean;
          pipeline_local?: boolean;
          pipeline_visa?: boolean;
          slug?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      ats_submissions: {
        Row: {
          ats_type: string;
          city: string | null;
          company_name: string;
          country: string;
          country_flag: string;
          id: string;
          pipeline_global: boolean;
          pipeline_local: boolean;
          pipeline_visa: boolean;
          reviewed_at: string | null;
          reviewed_by: string | null;
          slug: string;
          status: string;
          submitted_at: string;
          submitter_email: string | null;
          test_result: Json | null;
        };
        ComputedFields: never;
        Insert: {
          ats_type: string;
          city?: string | null;
          company_name: string;
          country: string;
          country_flag: string;
          id?: string;
          pipeline_global?: boolean;
          pipeline_local?: boolean;
          pipeline_visa?: boolean;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          slug: string;
          status?: string;
          submitted_at?: string;
          submitter_email?: string | null;
          test_result?: Json | null;
        };
        Update: {
          ats_type?: string;
          city?: string | null;
          company_name?: string;
          country?: string;
          country_flag?: string;
          id?: string;
          pipeline_global?: boolean;
          pipeline_local?: boolean;
          pipeline_visa?: boolean;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          slug?: string;
          status?: string;
          submitted_at?: string;
          submitter_email?: string | null;
          test_result?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "ats_submissions_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "user_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      cron_logs_v2: {
        Row: {
          duration_ms: number | null;
          errors: string[] | null;
          id: string;
          run_at: string;
          run_id: string | null;
          source_health: Json | null;
          total_fetched: number | null;
          trigger: string | null;
          warnings: string[] | null;
        };
        ComputedFields: never;
        Insert: {
          duration_ms?: number | null;
          errors?: string[] | null;
          id?: string;
          run_at?: string;
          run_id?: string | null;
          source_health?: Json | null;
          total_fetched?: number | null;
          trigger?: string | null;
          warnings?: string[] | null;
        };
        Update: {
          duration_ms?: number | null;
          errors?: string[] | null;
          id?: string;
          run_at?: string;
          run_id?: string | null;
          source_health?: Json | null;
          total_fetched?: number | null;
          trigger?: string | null;
          warnings?: string[] | null;
        };
        Relationships: [];
      };
      cron_run_lock: {
        Row: {
          acquired_at: string;
          name: string;
          token: string;
        };
        ComputedFields: never;
        Insert: {
          acquired_at?: string;
          name: string;
          token: string;
        };
        Update: {
          acquired_at?: string;
          name?: string;
          token?: string;
        };
        Relationships: [];
      };
      default_settings: {
        Row: {
          blacklisted_locations: string[];
          bonus_skills: string[];
          email_alerts_enabled: boolean | null;
          excluded_keywords: string[];
          expert_skills: string[];
          gemini_filter_prompt: string | null;
          global_mode_allowed_locations: string[];
          global_mode_blocked_regions: string[];
          id: number;
          job_age_days: number;
          junior_keywords: string[];
          mid_keywords: string[];
          pipeline_global: boolean;
          pipeline_local: boolean;
          pipeline_visa: boolean;
          required_keywords: string[];
          salary_reminder_enabled: boolean;
          score_denominator: number;
          scoring_weights: NonNullable<Json>;
          secondary_skills: string[];
          senior_keywords: string[];
          seniority_allow_mid: boolean;
          seniority_levels: string[];
          staff_keywords: string[];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          blacklisted_locations?: string[];
          bonus_skills?: string[];
          email_alerts_enabled?: boolean | null;
          excluded_keywords?: string[];
          expert_skills?: string[];
          gemini_filter_prompt?: string | null;
          global_mode_allowed_locations?: string[];
          global_mode_blocked_regions?: string[];
          id?: number;
          job_age_days?: number;
          junior_keywords?: string[];
          mid_keywords?: string[];
          pipeline_global?: boolean;
          pipeline_local?: boolean;
          pipeline_visa?: boolean;
          required_keywords?: string[];
          salary_reminder_enabled?: boolean;
          score_denominator?: number;
          scoring_weights?: NonNullable<Json>;
          secondary_skills?: string[];
          senior_keywords?: string[];
          seniority_allow_mid?: boolean;
          seniority_levels?: string[];
          staff_keywords?: string[];
          updated_at?: string;
        };
        Update: {
          blacklisted_locations?: string[];
          bonus_skills?: string[];
          email_alerts_enabled?: boolean | null;
          excluded_keywords?: string[];
          expert_skills?: string[];
          gemini_filter_prompt?: string | null;
          global_mode_allowed_locations?: string[];
          global_mode_blocked_regions?: string[];
          id?: number;
          job_age_days?: number;
          junior_keywords?: string[];
          mid_keywords?: string[];
          pipeline_global?: boolean;
          pipeline_local?: boolean;
          pipeline_visa?: boolean;
          required_keywords?: string[];
          salary_reminder_enabled?: boolean;
          score_denominator?: number;
          scoring_weights?: NonNullable<Json>;
          secondary_skills?: string[];
          senior_keywords?: string[];
          seniority_allow_mid?: boolean;
          seniority_levels?: string[];
          staff_keywords?: string[];
          updated_at?: string;
        };
        Relationships: [];
      };
      raw_jobs: {
        Row: {
          ats_type: string | null;
          city: string | null;
          company: string;
          content_hash: string | null;
          country: string;
          country_code: string | null;
          country_flag: string;
          created_at: string;
          date_unknown: boolean;
          description: string;
          description_hydrated_at: string | null;
          employment_types: string[];
          fetched_at: string;
          first_seen_at: string | null;
          first_seen_basis: string;
          id: string;
          is_remote: boolean;
          language_evidence: string | null;
          language_requirements: string[];
          last_changed_at: string | null;
          last_seen_at: string | null;
          last_seen_run_id: string | null;
          location: string;
          mode: string;
          posted_at: string | null;
          revision_count: number;
          salary: string | null;
          source_country_code: string | null;
          source_location: string | null;
          source_name: string | null;
          title: string;
          url: string;
          visa_sponsorship: boolean;
          work_authorization_evidence: string | null;
          work_authorization_status: string;
          workplace_type: string;
        };
        ComputedFields: never;
        Insert: {
          ats_type?: string | null;
          city?: string | null;
          company: string;
          content_hash?: string | null;
          country: string;
          country_code?: string | null;
          country_flag: string;
          created_at?: string;
          date_unknown?: boolean;
          description: string;
          description_hydrated_at?: string | null;
          employment_types?: string[];
          fetched_at?: string;
          first_seen_at?: string | null;
          first_seen_basis?: string;
          id: string;
          is_remote?: boolean;
          language_evidence?: string | null;
          language_requirements?: string[];
          last_changed_at?: string | null;
          last_seen_at?: string | null;
          last_seen_run_id?: string | null;
          location: string;
          mode: string;
          posted_at?: string | null;
          revision_count?: number;
          salary?: string | null;
          source_country_code?: string | null;
          source_location?: string | null;
          source_name?: string | null;
          title: string;
          url: string;
          visa_sponsorship?: boolean;
          work_authorization_evidence?: string | null;
          work_authorization_status?: string;
          workplace_type?: string;
        };
        Update: {
          ats_type?: string | null;
          city?: string | null;
          company?: string;
          content_hash?: string | null;
          country?: string;
          country_code?: string | null;
          country_flag?: string;
          created_at?: string;
          date_unknown?: boolean;
          description?: string;
          description_hydrated_at?: string | null;
          employment_types?: string[];
          fetched_at?: string;
          first_seen_at?: string | null;
          first_seen_basis?: string;
          id?: string;
          is_remote?: boolean;
          language_evidence?: string | null;
          language_requirements?: string[];
          last_changed_at?: string | null;
          last_seen_at?: string | null;
          last_seen_run_id?: string | null;
          location?: string;
          mode?: string;
          posted_at?: string | null;
          revision_count?: number;
          salary?: string | null;
          source_country_code?: string | null;
          source_location?: string | null;
          source_name?: string | null;
          title?: string;
          url?: string;
          visa_sponsorship?: boolean;
          work_authorization_evidence?: string | null;
          work_authorization_status?: string;
          workplace_type?: string;
        };
        Relationships: [];
      };
      salary_reports: {
        Row: {
          amount: number | null;
          currency: string;
          employment_type: string | null;
          id: string;
          last_updated_at: string;
          original_amount: number | null;
          original_currency: string | null;
          pipeline: string | null;
          reminder_sent_at: string | null;
          reported_at: string;
          role_title: string;
          salary_egp: number | null;
          salary_usd: number | null;
          source: string;
          source_record_key: string | null;
          usd_amount: number | null;
          usd_conversion_rate: number | null;
          usd_rate_as_of: string | null;
          usd_rate_source: string | null;
          user_id: string | null;
          work_arrangement: string | null;
          years_experience: number;
          years_experience_exact: number | null;
        };
        ComputedFields: never;
        Insert: {
          amount?: number | null;
          currency: string;
          employment_type?: string | null;
          id?: string;
          last_updated_at?: string;
          original_amount?: number | null;
          original_currency?: string | null;
          pipeline?: string | null;
          reminder_sent_at?: string | null;
          reported_at?: string;
          role_title: string;
          salary_egp?: number | null;
          salary_usd?: number | null;
          source?: string;
          source_record_key?: string | null;
          usd_amount?: number | null;
          usd_conversion_rate?: number | null;
          usd_rate_as_of?: string | null;
          usd_rate_source?: string | null;
          user_id?: string | null;
          work_arrangement?: string | null;
          years_experience: number;
          years_experience_exact?: number | null;
        };
        Update: {
          amount?: number | null;
          currency?: string;
          employment_type?: string | null;
          id?: string;
          last_updated_at?: string;
          original_amount?: number | null;
          original_currency?: string | null;
          pipeline?: string | null;
          reminder_sent_at?: string | null;
          reported_at?: string;
          role_title?: string;
          salary_egp?: number | null;
          salary_usd?: number | null;
          source?: string;
          source_record_key?: string | null;
          usd_amount?: number | null;
          usd_conversion_rate?: number | null;
          usd_rate_as_of?: string | null;
          usd_rate_source?: string | null;
          user_id?: string | null;
          work_arrangement?: string | null;
          years_experience?: number;
          years_experience_exact?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "salary_reports_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "user_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      source_fetch_attempts: {
        Row: {
          ats_type: string;
          budget_exceeded: boolean;
          cache_hit_detail_count: number;
          changed_count: number;
          company_id: string;
          company_name: string;
          completed_at: string | null;
          cooldown_blocked: boolean;
          created_at: string;
          detail_request_count: number;
          duration_ms: number | null;
          error_class: string | null;
          error_message: string | null;
          initial_request_count: number;
          lineage_enabled: boolean;
          list_request_count: number;
          mode: string;
          new_count: number;
          new_de_count: number;
          new_de_student_count: number;
          new_job_ids: string[];
          new_student_count: number;
          normalized_count: number;
          page_request_count: number;
          partial_persist: boolean;
          persisted_count: number;
          provider_raw_count: number;
          request_attempts: number;
          request_duration_ms: number;
          retry_after_429_count: number;
          retry_count: number;
          run_id: string;
          selected_at: string;
          slug: string;
          started_at: string | null;
          state: string;
          status_class_counts: NonNullable<Json>;
          trigger: string;
          unchanged_count: number;
          unpersisted_job_ids: string[];
          upsert_failure_count: number;
          valid_empty_count: number;
        };
        ComputedFields: never;
        Insert: {
          ats_type: string;
          budget_exceeded?: boolean;
          cache_hit_detail_count?: number;
          changed_count?: number;
          company_id: string;
          company_name: string;
          completed_at?: string | null;
          cooldown_blocked?: boolean;
          created_at?: string;
          detail_request_count?: number;
          duration_ms?: number | null;
          error_class?: string | null;
          error_message?: string | null;
          initial_request_count?: number;
          lineage_enabled?: boolean;
          list_request_count?: number;
          mode: string;
          new_count?: number;
          new_de_count?: number;
          new_de_student_count?: number;
          new_job_ids?: string[];
          new_student_count?: number;
          normalized_count?: number;
          page_request_count?: number;
          partial_persist?: boolean;
          persisted_count?: number;
          provider_raw_count?: number;
          request_attempts?: number;
          request_duration_ms?: number;
          retry_after_429_count?: number;
          retry_count?: number;
          run_id: string;
          selected_at: string;
          slug: string;
          started_at?: string | null;
          state: string;
          status_class_counts?: NonNullable<Json>;
          trigger: string;
          unchanged_count?: number;
          unpersisted_job_ids?: string[];
          upsert_failure_count?: number;
          valid_empty_count?: number;
        };
        Update: {
          ats_type?: string;
          budget_exceeded?: boolean;
          cache_hit_detail_count?: number;
          changed_count?: number;
          company_id?: string;
          company_name?: string;
          completed_at?: string | null;
          cooldown_blocked?: boolean;
          created_at?: string;
          detail_request_count?: number;
          duration_ms?: number | null;
          error_class?: string | null;
          error_message?: string | null;
          initial_request_count?: number;
          lineage_enabled?: boolean;
          list_request_count?: number;
          mode?: string;
          new_count?: number;
          new_de_count?: number;
          new_de_student_count?: number;
          new_job_ids?: string[];
          new_student_count?: number;
          normalized_count?: number;
          page_request_count?: number;
          partial_persist?: boolean;
          persisted_count?: number;
          provider_raw_count?: number;
          request_attempts?: number;
          request_duration_ms?: number;
          retry_after_429_count?: number;
          retry_count?: number;
          run_id?: string;
          selected_at?: string;
          slug?: string;
          started_at?: string | null;
          state?: string;
          status_class_counts?: NonNullable<Json>;
          trigger?: string;
          unchanged_count?: number;
          unpersisted_job_ids?: string[];
          upsert_failure_count?: number;
          valid_empty_count?: number;
        };
        Relationships: [];
      };
      source_schedule_shadow_observations: {
        Row: {
          actual_selected_task_keys: string[];
          capacity_infeasible: boolean;
          core_deferred_count: number;
          created_at: string;
          due_background_count: number;
          due_core_count: number;
          hypothetical_background_task_keys: string[];
          hypothetical_core_task_keys: string[];
          hypothetical_selected_task_keys: string[];
          max_due_lateness_ms: number;
          observed_at: string;
          policy_version: string;
          run_id: string;
          selection_snapshot: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          actual_selected_task_keys?: string[];
          capacity_infeasible?: boolean;
          core_deferred_count?: number;
          created_at?: string;
          due_background_count?: number;
          due_core_count?: number;
          hypothetical_background_task_keys?: string[];
          hypothetical_core_task_keys?: string[];
          hypothetical_selected_task_keys?: string[];
          max_due_lateness_ms?: number;
          observed_at: string;
          policy_version: string;
          run_id: string;
          selection_snapshot?: NonNullable<Json>;
        };
        Update: {
          actual_selected_task_keys?: string[];
          capacity_infeasible?: boolean;
          core_deferred_count?: number;
          created_at?: string;
          due_background_count?: number;
          due_core_count?: number;
          hypothetical_background_task_keys?: string[];
          hypothetical_core_task_keys?: string[];
          hypothetical_selected_task_keys?: string[];
          max_due_lateness_ms?: number;
          observed_at?: string;
          policy_version?: string;
          run_id?: string;
          selection_snapshot?: NonNullable<Json>;
        };
        Relationships: [];
      };
      source_schedule_state: {
        Row: {
          cadence_class: string | null;
          company_id: string;
          created_at: string;
          due_class: string;
          fairness_cycle_key: string | null;
          hard_failure_count: number;
          last_completed_at: string | null;
          last_selected_at: string | null;
          last_started_at: string | null;
          last_success_at: string | null;
          low_relevance_count: number;
          manual_override_kind: string | null;
          manual_override_reason: string | null;
          manual_override_set_at: string | null;
          manual_override_until: string | null;
          mode: string;
          next_eligible_at: string | null;
          paused_until: string | null;
          policy_version: string;
          priority_class: string | null;
          review_state: string;
          review_updated_at: string | null;
          schedule_score: number | null;
          schedule_score_explanation: NonNullable<Json>;
          transient_failure_count: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cadence_class?: string | null;
          company_id: string;
          created_at?: string;
          due_class?: string;
          fairness_cycle_key?: string | null;
          hard_failure_count?: number;
          last_completed_at?: string | null;
          last_selected_at?: string | null;
          last_started_at?: string | null;
          last_success_at?: string | null;
          low_relevance_count?: number;
          manual_override_kind?: string | null;
          manual_override_reason?: string | null;
          manual_override_set_at?: string | null;
          manual_override_until?: string | null;
          mode: string;
          next_eligible_at?: string | null;
          paused_until?: string | null;
          policy_version?: string;
          priority_class?: string | null;
          review_state?: string;
          review_updated_at?: string | null;
          schedule_score?: number | null;
          schedule_score_explanation?: NonNullable<Json>;
          transient_failure_count?: number;
          updated_at?: string;
        };
        Update: {
          cadence_class?: string | null;
          company_id?: string;
          created_at?: string;
          due_class?: string;
          fairness_cycle_key?: string | null;
          hard_failure_count?: number;
          last_completed_at?: string | null;
          last_selected_at?: string | null;
          last_started_at?: string | null;
          last_success_at?: string | null;
          low_relevance_count?: number;
          manual_override_kind?: string | null;
          manual_override_reason?: string | null;
          manual_override_set_at?: string | null;
          manual_override_until?: string | null;
          mode?: string;
          next_eligible_at?: string | null;
          paused_until?: string | null;
          policy_version?: string;
          priority_class?: string | null;
          review_state?: string;
          review_updated_at?: string | null;
          schedule_score?: number | null;
          schedule_score_explanation?: NonNullable<Json>;
          transient_failure_count?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      storage: {
        Row: {
          data: Json | null;
          key: string;
        };
        ComputedFields: never;
        Insert: {
          data?: Json | null;
          key: string;
        };
        Update: {
          data?: Json | null;
          key?: string;
        };
        Relationships: [];
      };
      tracker_entries: {
        Row: {
          applied_at: string | null;
          created_at: string;
          id: string;
          job_id: string;
          job_snapshot: NonNullable<Json>;
          last_status_change: string;
          notes: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          applied_at?: string | null;
          created_at?: string;
          id?: string;
          job_id: string;
          job_snapshot: NonNullable<Json>;
          last_status_change?: string;
          notes?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          applied_at?: string | null;
          created_at?: string;
          id?: string;
          job_id?: string;
          job_snapshot?: NonNullable<Json>;
          last_status_change?: string;
          notes?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tracker_entries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "user_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      user_emailed_job_candidates: {
        Row: {
          emailed_at: string;
          job_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          emailed_at?: string;
          job_id: string;
          user_id: string;
        };
        Update: {
          emailed_at?: string;
          job_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_emailed_job_candidates_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "raw_jobs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_emailed_job_candidates_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "user_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      user_job_gemini_reviews: {
        Row: {
          gemini_pass: boolean;
          gemini_reason: string | null;
          job_id: string;
          prompt_hash: string;
          reviewed_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          gemini_pass: boolean;
          gemini_reason?: string | null;
          job_id: string;
          prompt_hash: string;
          reviewed_at?: string;
          user_id: string;
        };
        Update: {
          gemini_pass?: boolean;
          gemini_reason?: string | null;
          job_id?: string;
          prompt_hash?: string;
          reviewed_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_job_gemini_reviews_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "raw_jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      user_jobs_cache: {
        Row: {
          cached_at: string;
          jobs: NonNullable<Json>;
          pipeline_log: Json | null;
          raw_pool_version: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cached_at?: string;
          jobs?: NonNullable<Json>;
          pipeline_log?: Json | null;
          raw_pool_version?: string | null;
          user_id: string;
        };
        Update: {
          cached_at?: string;
          jobs?: NonNullable<Json>;
          pipeline_log?: Json | null;
          raw_pool_version?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_jobs_cache_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "user_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      user_profiles: {
        Row: {
          created_at: string;
          email: string;
          gemini_api_key: string | null;
          id: string;
          is_active: boolean;
          last_active_at: string | null;
          onboarding_complete: boolean;
          role: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          email: string;
          gemini_api_key?: string | null;
          id: string;
          is_active?: boolean;
          last_active_at?: string | null;
          onboarding_complete?: boolean;
          role?: string;
        };
        Update: {
          created_at?: string;
          email?: string;
          gemini_api_key?: string | null;
          id?: string;
          is_active?: boolean;
          last_active_at?: string | null;
          onboarding_complete?: boolean;
          role?: string;
        };
        Relationships: [];
      };
      user_settings: {
        Row: {
          blacklisted_locations: string[] | null;
          bonus_skills: string[] | null;
          email_alerts_enabled: boolean | null;
          excluded_keywords: string[] | null;
          expert_skills: string[] | null;
          gemini_filter_prompt: string | null;
          global_mode_allowed_locations: string[] | null;
          global_mode_blocked_regions: string[] | null;
          job_age_days: number | null;
          junior_keywords: string[] | null;
          mid_keywords: string[] | null;
          pipeline_global: boolean | null;
          pipeline_local: boolean | null;
          pipeline_visa: boolean | null;
          required_keywords: string[] | null;
          salary_reminder_enabled: boolean | null;
          score_denominator: number | null;
          scoring_weights: Json | null;
          search_profile: NonNullable<Json>;
          secondary_skills: string[] | null;
          senior_keywords: string[] | null;
          seniority_allow_mid: boolean | null;
          seniority_levels: string[] | null;
          staff_keywords: string[] | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          blacklisted_locations?: string[] | null;
          bonus_skills?: string[] | null;
          email_alerts_enabled?: boolean | null;
          excluded_keywords?: string[] | null;
          expert_skills?: string[] | null;
          gemini_filter_prompt?: string | null;
          global_mode_allowed_locations?: string[] | null;
          global_mode_blocked_regions?: string[] | null;
          job_age_days?: number | null;
          junior_keywords?: string[] | null;
          mid_keywords?: string[] | null;
          pipeline_global?: boolean | null;
          pipeline_local?: boolean | null;
          pipeline_visa?: boolean | null;
          required_keywords?: string[] | null;
          salary_reminder_enabled?: boolean | null;
          score_denominator?: number | null;
          scoring_weights?: Json | null;
          search_profile?: NonNullable<Json>;
          secondary_skills?: string[] | null;
          senior_keywords?: string[] | null;
          seniority_allow_mid?: boolean | null;
          seniority_levels?: string[] | null;
          staff_keywords?: string[] | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          blacklisted_locations?: string[] | null;
          bonus_skills?: string[] | null;
          email_alerts_enabled?: boolean | null;
          excluded_keywords?: string[] | null;
          expert_skills?: string[] | null;
          gemini_filter_prompt?: string | null;
          global_mode_allowed_locations?: string[] | null;
          global_mode_blocked_regions?: string[] | null;
          job_age_days?: number | null;
          junior_keywords?: string[] | null;
          mid_keywords?: string[] | null;
          pipeline_global?: boolean | null;
          pipeline_local?: boolean | null;
          pipeline_visa?: boolean | null;
          required_keywords?: string[] | null;
          salary_reminder_enabled?: boolean | null;
          score_denominator?: number | null;
          scoring_weights?: Json | null;
          search_profile?: NonNullable<Json>;
          secondary_skills?: string[] | null;
          senior_keywords?: string[] | null;
          seniority_allow_mid?: boolean | null;
          seniority_levels?: string[] | null;
          staff_keywords?: string[] | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_settings_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "user_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      increment_domain_counts: {
        Args: { increments: Json };
        Returns: undefined;
      };
      jr_acquire_cron_run_lock: {
        Args: { p_stale_after_seconds?: number; p_token: string };
        Returns: boolean;
      };
      jr_escape_regex_term: { Args: { term: string }; Returns: string };
      jr_get_filtered_raw_jobs: {
        Args: {
          p_all_level_terms: string[];
          p_blacklist_terms: string[];
          p_excluded_terms: string[];
          p_global_allowed_terms: string[];
          p_global_blocked_terms: string[];
          p_job_age_days: number;
          p_limit?: number;
          p_modes: string[];
          p_required_terms: string[];
          p_selected_level_terms: string[];
          p_skill_terms: string[];
        };
        Returns: Json;
      };
      jr_get_filtered_raw_jobs_for_profile: {
        Args: {
          p_all_level_terms: string[];
          p_blacklist_terms: string[];
          p_excluded_terms: string[];
          p_global_allowed_terms: string[];
          p_global_blocked_terms: string[];
          p_job_age_days: number;
          p_limit?: number;
          p_modes: string[];
          p_required_terms: string[];
          p_search_profile: Json;
          p_selected_level_terms: string[];
          p_skill_terms: string[];
        };
        Returns: Json;
      };
      jr_prune_stale_untracked_raw_jobs: {
        Args: { p_cutoff: string };
        Returns: number;
      };
      jr_release_cron_run_lock: {
        Args: { p_token: string };
        Returns: undefined;
      };
      jr_substring_pattern: { Args: { terms: string[] }; Returns: string };
      jr_upsert_raw_jobs: {
        Args: { p_rows: Json; p_run_id?: string };
        Returns: {
          job_id: string;
          outcome: string;
        }[];
      };
      jr_word_boundary_pattern: { Args: { terms: string[] }; Returns: string };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
