-- 2026-12-11 ManyMotions(장면 생성·ElevenLabs 내레이션)를 걷어 낸다. 장면은 Gemini, 내레이션은 Google Chirp 3 HD 만 쓴다.
--   - provider_accounts: ManyMotions 잔여 크레딧 기록. 더 조회하지 않는다.
--   - settings.monthly_credit_limit: ManyMotions 월 크레딧 한도. 한도 없이 사용량만 보여 준다.
--   - provider_probes.tools / listings: ManyMotions 도구·모델 목록 원문. Claude 모델 목록(claude_models)만 남긴다.
--   - episodes.credits_used: 쓰지 않던 크레딧 합계(항상 0).
--   - ElevenLabs 목소리·음성 모델을 고른 값은 비워 기본(Chirp)으로 열리게 한다. 만들어 둔 내레이션 파일과
--     assets.credits / mm_job_id(예전 생성 기록)는 그대로 둔다.
drop table provider_accounts;

alter table settings drop column monthly_credit_limit;

alter table provider_probes
  drop column tools,
  drop column listings;

update settings set voice = null where voice is not null and voice not like 'ko-KR-Chirp3-HD-%';
update settings set voice_model = null where voice_model is not null and voice_model <> 'chirp3-hd';
update episodes set voice_id = null where voice_id is not null and voice_id not like 'ko-KR-Chirp3-HD-%';
update episodes set voice_model = null where voice_model is not null and voice_model <> 'chirp3-hd';

-- episodes.credits_used: 처음부터 쓰지 않던 크레딧 합계(항상 0). 비용은 assets 에 생성물마다 남는다.
alter table episodes drop column credits_used;
