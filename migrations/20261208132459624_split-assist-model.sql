-- 대본 모델과 보조 모델을 나눈다(2026-12-08).
--   script_model : 기획안을 고른 뒤의 대본 생성(조사 + 글). 비워 두면 Sonnet 5.5(앱 기본값).
--   assist_model : 추천·스토리 후보, 하박 제목 짓기·이미지 프롬프트. 비워 두면 Haiku 5.5(앱 기본값).
-- 지금까지는 둘 다 script_model 하나였고 Haiku 5.5 로 저장돼 있었다. 대본은 새 기본값(Sonnet 5.5)을 쓰게 비운다.
alter table settings add column assist_model text;
update settings set script_model = null, updated_at = now() where script_model = 'claude-haiku-5-5';
