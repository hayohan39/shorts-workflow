-- 산모건강 뚱이씨 시작 준비(2027-01-02 사용자 결정). 자동 운전은 끈 채로 둔다: 처음 2편은 사람이 보고 올린 뒤에 켠다.

-- 자동 운전이 꺼진 채널에서 만든 영상은 올리지 않고 사람의 확인을 기다린다.
alter table autopilot_runs drop constraint autopilot_runs_status_check;
alter table autopilot_runs add constraint autopilot_runs_status_check check (status in ('running', 'ready', 'scheduled', 'review', 'failed'));

update channels
   set voice_id = coalesce(voice_id, 'ko-KR-Chirp3-HD-Sulafat'), subtitle_font = 68, narration_speed = 1.1,
       autopilot_every_days = 3, autopilot_hour = 21, autopilot_monthly_usd = 7, updated_at = now()
 where slug = 'ttungi';

-- 다루지 않을 주제. 추천·주제 심사는 ideas:ttungi 를, 대본 작성·사실 검토는 script:ttungi 를 본다.
insert into prompts (key, version, body)
select latest.key, latest.version + 1, latest.body || added.text
  from (select distinct on (key) key, version, body from prompts where key in ('ideas:ttungi', 'script:ttungi') order by key, version desc) latest
  join (values
    ('ideas:ttungi', E'\n- 다루지 않는 주제: 유산·사산·난임, 약(처방약·일반약·한약), 출혈·진통·고열 같은 응급 상황, 질병의 치료와 개선법(임신성 당뇨·임신중독증·다낭성 난소 증후군 등). 몸의 변화가 왜 생기는지, 생활 속 궁금증처럼 가볍고 안심되는 주제를 고른다.\n- 겁을 주는 제목과 "절대 먹으면 안 된다" 같은 단정은 쓰지 않는다.'),
    ('script:ttungi', E'\n# 다루지 않는 주제\n- 유산·사산·난임, 약(처방약·일반약·한약), 출혈·진통·고열 같은 응급 상황, 질병의 치료와 개선법은 다루지 않는다. 지나가는 말로도 넣지 않는다.\n- 임신 시기와 몸 상태에 따라 다를 수 있는 내용은 모두에게 맞는 것처럼 말하지 않는다.')
  ) as added (key, text) using (key);

-- 산모건강 꿀팁의 예시 중 질병 개선법을 생활 궁금증으로 바꾼다. 그 사이 고쳐 예시가 없으면 그대로 둔다.
insert into prompts (key, version, body)
select key, version + 1, replace(body, '다낭성 증후군을 갖고 있는 여성이 지키면 다낭성을 개선시키기 위한 운동 or 식이요법', '임신 중에 왜 왼쪽으로 누워 자라고 할까?')
  from (select p.key, p.version, p.body from prompts p join channel_categories c on p.key = 'ideas:category:' || c.id
         where c.channel = 'ttungi' order by p.version desc) latest
 where body like '%다낭성 증후군을 갖고 있는 여성이%'
   and version = (select max(version) from prompts p where p.key = latest.key);
