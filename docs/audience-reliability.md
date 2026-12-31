# ASAD 청중 모드 · 장시간 운영과 번역 검토

[기존 사용법](audience.md) · [현장 설치와 1,000문장 기준선](audience-field.md) · [평가 데이터 고정 기록](../benchmarks/audience/frozen5k.json)

이 브랜치는 #220과 #221을 차례로 포함한다. 기존 Live, Counter, Earbud, 로컬 번역팩, 직접 통역, QR 공유, 원고와 조직별 표현을 그대로 쓸 수 있다. 실제 참석자와 기기에서 검증하기 전에는 중요한 내용을 진행자가 검토한다.

## 진행자 사용법

1. **음성**. /audience/host에서 한국어 기기 음성 인식을 준비한다. 주변 소음이나 스피커 울림이 있으면 마이크를 켜기 전에 억제를 요청한다. 믹서 입력에서는 기본값부터 시험한다. 브라우저가 설정을 지원하지 않을 수 있다. 옵션을 켜면 확정 구간의 앞뒤에서 일관된 40~250ms 단일 반향도 기기 안에서 감쇠한다. 복잡하게 울리는 객석이나 여러 화자가 겹친 입력은 분리하지 못한다. 기존 브라우저 음성 인식은 제공사로 소리가 전송될 수 있다.
2. **문맥**. 발표자가 앞서 언급한 인물, 단체, 성경 본문, 학술 개념, 회의 결정을 다시 가리키면 관련 이전 발언을 진행자에게 보여 준다. 안내 내용이 달라지거나 후보가 여럿이면 선택 검토에서 대기한다. 원문을 수정하면 이전 후보도 갱신된다. 후보는 규칙으로 찾으므로 동명이인이나 암묵적인 지시 대상은 사람이 확인한다.
3. **검토**. 선택 검토 또는 전 문장 검토를 켜면 숫자, 대상별 수량, 단위, 조건, 예외, 부정, 일부 고유명사를 대조한다. 의심되는 초안은 연결된 역방향 번역기로 다시 확인한다. 기본 번역과 별도로 로컬 보조 엔진을 연결하면 두 결과를 함께 볼 수 있다. 기본 번역이 거부되어 보조 엔진으로 대체된 경우 한 결과만 표시하고 검토를 요청한다. 역번역 오류 자체도 가능하다. 불일치할 때는 원문을 우선하고 확인할 수 없는 문장은 건너뛴다.
4. **분야**. 발표 분야에서 일반, 예배·설교, 출입국·행정, 교육·강의, 회의·컨퍼런스, 관광·행사, 의료 안내 중 고른다. 분야별 한영 용어, 발표자 제공 원고의 관련 행, 본문 위치가 검토 화면에 표시된다. 이 정보가 자막에 자동 삽입되지는 않는다. 조직별 표현에는 검수한 완전한 문장만 등록한다. 의료 안내는 공개 가능한 비식별 내용을 입력하고 담당자가 매번 확인한다. 첫 자막과 교정 모두 승인이 필요하다. 효능이나 자격을 판단하는 기능은 없다.
5. **재안내**. 중요 안내를 고정한 뒤 정정 승인할 때 확인 문항을 켠다. 최신·이전·모름·미응답은 확인 문항을 연 탭 기준이다. 언어를 바꾸면 같은 응답이 새 언어로 이동한다. 새로고침과 복수 탭은 별도 참여로 잡힐 수 있다. 다른 응답이나 미응답이 남은 언어에서 최신 내용을 미리 보고 다시 보내기를 누른다. 해당 언어 화면에 최신 정보만 큰 글자로 추가되고 읽기 기능을 켠 경우 음성도 재생된다. 질문이나 응답은 다른 청중에게 보이지 않는다. 재안내 후 해당 언어의 직전 최신 선택 탭 수를 볼 수 있다. 최신 선택은 이해도나 실제 이동의 증거가 아니다.

## 처리 경계

- 로컬 인식은 시작 전 최대 250ms를 보존한다. 0.5초 무음 또는 14초 경계에서 인식을 요청하고, 발화가 계속되면 확정 전 미리보기를 지원한다. 브라우저가 논리 코어 8개와 메모리 8GB 이상을 모두 보고한 경우만 미리보기를 시도하고, 처리 시간이 950ms를 넘으면 확정 우선으로 바꾼다. 오디오 버퍼와 인식 대기는 별개다. 기기 부하가 커지면 최대 12구간·28초까지만 대기시키고 초과, 인식 실패, 반복 출력 누락을 진행자에게 표시한다. 음성 입력을 끄면 미처리 오디오를 버린다. 질문과 원고는 인식기에 넣지 않는다.
- 방의 최대 수명과 유휴 만료는 종전처럼 4시간과 90초다. 청중은 최근 24개 자막에 접근한다. 진행자 기기에는 최근 384개까지 발화 단서가 남고 방을 닫으면 비운다. 직접 저장한 조직별 표현은 별도로 삭제한다. 진행자에게만 보이는 후보·검토 정보는 공개 자막 자료형에 없다.
- 보조 비교·역번역의 대기는 각 6초로 제한한다. 언어당 한 번 처리하고 청중 수만큼 다시 번역하지 않는다. 계산량이 큰 기기 내 추론은 자막을 늦출 수 있다. 복수 언어를 실제로 쓸 때는 행사 전에 같은 설정으로 충분한 시간 동안 확인한다. 한국어·영어 중심 규칙은 다른 언어의 오류까지 검증하지 않는다.
- 재안내는 방 진행자 키, 안내 버전, 언어, 해당 언어의 발송 횟수가 맞아야 한다. 한 안내당 언어별로 20회까지 허용하고, 새 정정 시 이전 집계와 재안내 상태를 초기화한다. 취합 범위는 안내당 최대 500개 응답 토큰이다. 공개 화면에는 현재 선택한 언어의 발송 횟수와 이미 승인된 정보만 추가된다.

## 한국어에서 영어로 5,000문장

이전 FLORES 자료와 두 번역팩은 [설치 및 재현 순서](audience-field.md)를 따른다. 새 데이터는 OPUS Tatoeba 2023-04-12, TED2020 v1, WikiMatrix v1의 공개 병렬문이다. 각 배포처 이용 조건을 확인한다. [고정 기록](../benchmarks/audience/frozen5k.json)에 있는 각 URL의 압축 파일을 ../ind 아래 키 이름에 .zip을 붙여 준비한다. bible-uedin은 종교 분량이 부족할 경우의 예비 자료였으며 최종 선택은 0건이다.

선정 시점과 동일한 코드는 이 통합 작업의 첫 번째 커밋에 있다. 한국어 주제 패턴과 길이·구두점 등 형식 조건을 적용했다. 정답 번역과 후보 번역의 유사도는 선정에 쓰지 않았다. 정규화, 숫자 치환, 같은 원문·같은 참조 번역, 이전 1,000쌍과의 중복을 검사했다. 아래 재현 명령은 프로젝트 루트와 비어 있는 별도 출력 폴더를 전제로 한다. 모델과 공개 자료는 저장소에 포함하지 않는다.

```sh
python -m pip install sentencepiece==0.2.3 ctranslate2==4.9.5 sacrebleu==2.6.0
python scripts/audience/freeze5k.py ../ind ../eval
cmp ../ind/frozen.json benchmarks/audience/frozen5k.json
python scripts/audience/audit5k.py ../ind ../eval
pack=../packs/Xenova/opus-mt-ko-en/d9fa1ac6008242100fecb4fff9b0a5917a1be81f
for part in 0 1 2
do
  node scripts/audience/opus.mjs "$pack" ../ind/src "../ind/opus$part" "$part" 3
done
python scripts/audience/engine.py ../eval/m2m ../ind/src ../ind/results-m2m
node --import tsx scripts/audience/replay.mjs ../ind --5k
python scripts/audience/score.py ../ind --5k
python scripts/audience/pilot.py blind ../ind --5k
```

검토 대상에 포함되는 조건을 실제 선택 검토와 같이 재현한다. 독립 문장별 평가이므로 과거 문맥, 원고, 조직 용어, 진행자 승인과 교정은 포함하지 않는다. 역번역이 판정을 자동 승인하지 않으므로 재현 시 역번역을 시뮬레이션하지 않는다. 원본 2종, 기본 검사 후 2종, 보조 엔진을 사용한 초안 및 선택 검토에서 무인 송출 가능한 출력의 점수를 구별한다. 빈 결과도 전체 점수의 분모에 남긴다. 주제어가 포함된 병렬문에는 실제 현장 대화가 아닌 서술문과 불완전한 정렬이 있을 수 있다. 두 모델의 사전학습 데이터와의 중복은 알 수 없다.

사람 검수 시 비공개 키는 분리하고 검수자 두 명에게 무작위 순서의 동일한 평가지를 따로 제공한다. 원문이나 번역을 외부에 공개하지 않는다. 두 파일을 review-a.csv와 review-b.csv로 보존하고 `python scripts/audience/pilot.py score ../ind --5k`로 채점한다. 미입력은 성공으로 처리하지 않는다.

## 검증 실행

```sh
node --conditions=react-server --import tsx scripts/audience/soak.mjs 180
node --conditions=react-server --import tsx scripts/audience/endurance.mjs 180
node --import tsx scripts/soak.mjs --minutes 180
node --import tsx scripts/soak-two-lane.mjs --minutes 180
node --import tsx scripts/audience/guard.mjs
```

endurance만 실제 시계로 방 서버 동작을 반복한다. 50개 논리 클라이언트가 2초 간격으로 읽고, 6초마다 한·영·일 자막을 보내며 20번째마다 수정 후 오래된 판본을 재전송한다. 나머지 장시간 시험은 가상 시계를 쓴다. Live 두 경로 시험의 처리 집계는 중복 억제를 포함한 엔진 내부 수치다. 번역문 의미가 100% 맞거나 매번 별도 자막이 표시됐음을 뜻하지 않는다.

```sh
npm run build
npm run start -- -p 3100
# 별도 셸
for b in chromium webkit
do
  node scripts/e2e-audience.mjs http://127.0.0.1:3100 "$b"
  node scripts/audience/field.mjs http://127.0.0.1:3100 "$b"
done
node scripts/audience/crowd.mjs http://127.0.0.1:3100
node scripts/audience/latency.mjs http://127.0.0.1:3100
ASAD_MODEL_ROOT=../packs ASAD_SPEECH_TEST=1 node scripts/e2e-audience-opus.mjs http://127.0.0.1:3100
```

latency는 실행 전 로컬 M2M-100 서버를 켜 두어야 한다. 설정은 [설치 안내](audience-field.md)를 따른다. crowd는 미리 제공한 번역을 전달한다. 마이크 시험은 로컬 WAV 파일을 한 번 재생한다. 마지막으로 임계치를 넘은 브라우저 음성 버퍼부터 초안 표시와 승인 후 청중 표시까지 별도로 잰다. 실제 객석에서의 발화 종료와 다를 수 있다.

[Google FLEURS 한국어 validation](https://huggingface.co/datasets/google/fleurs/resolve/refs%2Fconvert%2Fparquet/ko_kr/validation/0000.parquet) 파일 해시는 `fe165251431a7376f43502f326f636cc9c8c51d0584b9a21b880e359f2d4893b`이다. 14초 이하의 서로 다른 낭독을 자료 내 두 그룹에서 12개씩 뽑는다. 다음 24개는 발화 ID와 전사문 중복을 제외해 분리한다. 각 원본과 음량 25%, 120ms 반향, 합성 배경 소음 10dB 조건을 사용한다. 같은 발화의 변형을 새로운 발화나 화자로 세지 않는다. 기기 마이크와 브라우저 연산은 이 CPU 시험에 포함되지 않는다.

```sh
python -m pip install pyarrow
python scripts/audience/audio_fixture.py ../ind/fleurs.parquet ../ind/audio
python scripts/audience/audio_fixture.py ../ind/fleurs.parquet ../ind/holdout --holdout ../ind/audio
node --import tsx scripts/audience/acoustics.mjs ../packs ../ind/audio
node --import tsx scripts/audience/acoustics.mjs ../packs ../ind/holdout --holdout
node --import tsx scripts/audience/acoustics.mjs ../packs ../ind/audio --reduce-echo
node --import tsx scripts/audience/acoustics.mjs ../packs ../ind/holdout --holdout --reduce-echo
```

## 실기기와 비교 시험

- 실제 휴대전화에 대해 운영체제, 브라우저, 화면 폭, 음성 재생 지원을 기록한다. 권한 거절, 네트워크 단절과 복구, 화면 잠금 후 복귀, 언어 전환, 방 종료 후 재접속을 각각 확인한다. 창 50개와 물리 기기 50대는 별도 시험이다.
- `python scripts/audience/pair.py create ../trial.csv`로 가상 발화 12개의 두 시스템 순서를 배정한다. 참가자가 허용한 장소에서 가상의 문장만 녹음한다. 같은 WAV를 같은 음량·거리·배경·언어로 양쪽에 각각 한 번 재생한다. 파일 SHA-256을 기록한다. 비교 서비스를 이용할 수 없거나 비용이 발생한다면 결과를 비워 둔다.
- 발화 종료 후 표시까지를 밀리초 단위로 기록한다. 120초 안에 표시되지 않으면 visible만 0으로 두고 시간·채점 칸은 비운다. 두 명이 시스템 이름을 가린 자막을 독립적으로 보고 의미 전달과 중요 오류를 각 0 또는 1로 판정한다. 진행자가 판정값을 취합한 뒤 `python scripts/audience/pair.py score ../trial.csv`로 집계한다. WAV 해시, 순서, 누락 응답이 맞지 않으면 채점하지 않는다. 이 절차의 입력 검사는 실제 비교 성적을 대신하지 않는다.
