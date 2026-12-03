-- ==========================================================================
-- BONG HSK 3.0 · Supabase 하이브리드 동기화 테이블 (기존 aiocr_new 프로젝트 공용)
-- Supabase Dashboard > SQL Editor 에 붙여넣고 Run 하세요.
-- ==========================================================================

-- 1) 사용자 통합 학습 상태 (HSK 1~4급 SRS + 은행IT/상하이 회화 진도 + 마지막 듣기 위치 + 설정)
create table if not exists public.bong_user_state (
  sync_id text primary key,
  state_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2) 일별 학습 통계 로그 (최근 7~14일 학습 그래프 · 연속 학습 기록용)
create table if not exists public.bong_daily_logs (
  sync_id text not null,
  study_date date not null,
  solved_count int not null default 0,
  new_count int not null default 0,
  speaking_count int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (sync_id, study_date)
);

-- 3) RLS 설정 (aiocr_new와 동일하게 ID/PW 없이 publishable 키 + 개인 sync_id 기반 동기화)
alter table public.bong_user_state enable row level security;
alter table public.bong_daily_logs enable row level security;

drop policy if exists "bong_state_anon_all" on public.bong_user_state;
create policy "bong_state_anon_all"
  on public.bong_user_state for all
  using (true)
  with check (true);

drop policy if exists "bong_logs_anon_all" on public.bong_daily_logs;
create policy "bong_logs_anon_all"
  on public.bong_daily_logs for all
  using (true)
  with check (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.bong_user_state, public.bong_daily_logs to anon, authenticated;
