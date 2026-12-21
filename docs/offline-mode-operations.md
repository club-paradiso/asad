# 오프라인 모드 운영

1. 인터넷이 연결된 HTTPS 환경에서 `/live`의 고급 설정을 연다.
2. 번역만 준비하려면 **Download translation model**을 누른다. 음성과 번역을 함께 준비하려면 **Download Offline Models**를 누른다.
3. **Offline Ready**가 표시되면 **Offline Mode**를 켜고, 한국어 → 영어를 선택해 기기 마이크로 시작한다. 자동 번역 설정에서는 클라우드 실패나 쿼터 소진 시 준비된 로컬 번역이 작동한다.
4. 첫 사용 전 짧은 음성으로 점검한다. 기기 내 인식은 휴지 또는 청크 길이에 따라 한 번에 텍스트를 표시한다.
5. **Unavailable**이면 설정에 표시된 오류를 확인하고 인터넷 연결 후 준비를 다시 실행한다. 다운로드를 중단한 경우 검증된 파일부터 재사용한다. 재설치가 필요하면 세션을 종료하고 **Delete Cached Models**를 사용한다.

지원되지 않는 언어의 경우 기존 온라인 인식과 번역을 사용한다. 원격 휴대폰 마이크를 쓰던 세션은 기기 마이크로 자동 전환하지 않는다. 오프라인 모드에서 음성과 텍스트는 기기 안에서만 처리하며 기존 이력 저장은 사용자 설정에 따른다.

## 배포와 롤백

기존 Next.js/Vercel 프로젝트를 사용하며 필수 환경 변수 변경은 없다. `npm run build`가 공개 런타임 파일을 같은 출처에 준비한다. Vercel 운영 환경의 변수는 이름만 조회했다. Preview에서 기존 인증과 무료 공급자 정책을 확인하고, 실제 iPad 절차를 통과하기 전에는 운영 배포를 승격하지 않는다. 새 API 자격 증명, 과금 공급자, GPU 서버는 필요하지 않다.

기능 결함의 경우 사용자는 **Offline Mode**를 끄고 기존 인식 경로를 선택할 수 있다. 릴리스 롤백은 Vercel에서 직전 검증된 Production 배포로 되돌리거나 병합 이후 커밋을 되돌린다. 브라우저에 내려받은 모델까지 삭제하려면 기기에서 캐시 삭제를 실행한다.

## 기기 안 Whisper large-v3-turbo (다국어)

- 위치: 발표 통역하기 → 고급 설정 → 오프라인 통역 → **다국어 Whisper 받기**. 약 566 MB를 받는다.
- 조건: WebGPU와 shader-f16을 지원하는 브라우저(최신 크롬·엣지 PC). 지원하지 않으면 받기 전에 이유를 표시하고 아무것도 받지 않는다. WASM(CPU) 대체 실행은 없다.
- 언어: 한국어·영어·중국어·러시아어·몽골어·베트남어·인도네시아어·힌디어. 항상 언어를 지정해 실행하며 자동 감지하지 않는다.
- 발표 통역: 음성 인식 방식에서 **이 기기 · Whisper 다국어**를 고르면 8개 언어 중 입력 언어를 인식한다. 번역은 기존 방식 그대로다. 인터넷 없이 통역하기를 켜면 기존처럼 한국어 → 영어만 가능하다.
- QR 대화: 이 모델을 받은 기기에서는 해당 언어 음성 인식에 이 모델을 먼저 쓴다. 음성은 기기 밖으로 나가지 않는다. 실패하면 오류로 끝나며 브라우저 음성 인식이나 Hugging Face로 다시 보내지 않는다.
- 검증: `.github/workflows/whisper-turbo.yml`이 고정 리비전 파일의 크기와 SHA-256을 확인하고 FLEURS 표본으로 8개 언어를 CPU에서 받아쓴다. 브라우저 WebGPU 속도는 이 검사로 측정되지 않는다.

### 2026-12-18 CI 측정 (FLEURS validation, 언어당 3개, ONNX Runtime CPU 4코어)

고정 리비전 `360ebcde`의 q4f16 파일 7개 크기·SHA-256 일치. 같은 가중치를 CPU에서 받아쓴 결과다. 브라우저 WebGPU 속도가 아니다.

| 언어 | 평균 CER | 비고 |
| --- | ---: | --- |
| 영어 | 0.000 | |
| 러시아어 | 0.003 | |
| 중국어(간체) | 0.011 | |
| 베트남어 | 0.012 | |
| 한국어 | 0.028 | |
| 힌디어 | 0.034 | |
| 인도네시아어 | 0.069 | 지명 오인식 |
| 몽골어 | 0.781 | 3개 모두 크게 틀림, 1개는 같은 글자 반복 루프 |

- CPU 한 클립(6~15초) 처리 약 18~43초. WASM 대체 실행을 두지 않은 이유다.
- 반복 루프 출력은 서버·기기 안 경로 모두 실패로 처리하고 표시하지 않는다.
- 몽골어는 이 모델로 실사용하기 어렵다. 몽골어 방문객에게는 입력하기나 다른 모델(예: omniASR) 검토가 필요하다.

### PR #209 후속 품질 게이트 (검증 전 후보)

위 표는 **기존** 3개 표본 측정이며 다음 설정의 성능을 의미하지 않는다.
몽골어는 언어를 강제하고도 CER가 78.1%로, 자동 언어 감지 문제만으로 설명할 수 없다.
저자원 언어 학습량, Turbo 디코더·양자화, 음성 길이 및 반복 생성은 가능성이지 이 수치만으로 확인된 원인은 아니다.

- 브라우저와 CPU 벤치마크가 같은 `turboDecodeOptions`를 사용한다.
  몽골어에만 repetition penalty 1.1 및 4-token n-gram 차단을 적용한다(후보, 정확도 향상 미확인).
  나머지 언어는 deterministic greedy 설정을 유지한다.
- 반복/무의미 출력은 통역 결과로 사용하지 않는다. 반복되는 숫자 식별자는 차단하지 않는다.
  로컬 오류를 외부 STT로 재전송하는 경로를 추가하지 않는다.
- FLEURS validation의 10·50·90번 이후 3개 블록에서 중복 음성 해시·정규화 참조를 제외하고
  7개 언어 각 12개, 몽골어 24개(총 108개)를 측정한다. 기존 10~12번은 가능한 한 유지한다.
  Rows API의 데이터셋 revision 자체는 고정되지 않으므로 보고서의 row index, ID 및 audio SHA-256을 확인한다.
- mean CER와 corpus CER가 모두 언어별 상한 이하여야 한다. 단일 문장 CER는 80% 이하,
  빈 출력·반복 출력·누락·중복·로딩 실패·SHA 불일치는 모두 실패한다. 힌디어 등 결합문자도 CER에 포함한다.
  상한은 초기 운영 후보 기준일 뿐이며, 현장 정확도 인증을 의미하지 않는다.

| 언어 | 최소 표본 | mean 및 corpus CER 상한 |
|---|---:|---:|
| ko, en, zh, ru | 각 12 | 15% |
| vi, id, hi | 각 12 | 20% |
| mn | 24 | 30% |

실행:
```sh
node --test scripts/whisper-turbo-quality.test.mjs
node scripts/bench-whisper-turbo.mjs /tmp/asad-turbo /tmp/asad-turbo/report.json
# 동일 몽골어 음성에 기존 설정을 추가 실행하는 선택적 비교(느림)
TURBO_COMPARE_MN_BASELINE=1 node scripts/bench-whisper-turbo.mjs /tmp/asad-turbo /tmp/asad-turbo/ab.json
```

새 검사 실패를 우회해서 병합하지 않는다. 실제 모델 정확도, WebGPU 재생/메모리,
몽골어 원어민의 동의를 받은 비식별 민원 문장 홀드아웃, 여권번호·날짜·부정 표현 정확도를 별도 검증한다.
정확도가 부족하면 무료로 다운로드 가능한 별도 모델 또는 양자화 비교를 검토하고
몽골어는 입력 방식으로 안내한다. 무조건 동일한 Whisper 경로를 활성화하지 않는다.
GitHub Actions 사용량은 기존 계정 한도에 따르며 유료 inference, 새 API 키 또는 서버 비용은 추가하지 않는다.

### 몽골어 후속 검증 (2026-12-19)

고정된 공개 FLEURS 음성과 검증된 모델 파일로 CPU에서 비교했다. 6개 동일 음성의
mean CER: 기존 Whisper q4f16 104.2%, 후보 디코딩 44.6%, OmniASR CTC 300M FP32 15.2%.
별도 24개 문장은 CTC mean 16.7%, corpus 18.2%, 최대 39.9%, 거부/빈 출력/unknown 0건.
이 24개만의 몽골어 게이트는 통과했으나 전체 108개 게이트와 실제 브라우저 검증이 아니다.
CTC 실행은 Linux 프로세스의 네트워크 소켓을 차단했다. CTC 모델 파일은 약 1.30 GB이며
WebGPU 지원, 다운로드 및 모바일 메모리 검증 전에는 운영 모델로 등록하지 않는다.
기존 Whisper 로컬 몽골어는 품질 확인 전까지 보류하며 새 외부 STT 전송은 추가하지 않는다.

재현: 모델을 사전에 `<work>/models/<repo>/<path>`에 준비한다.
기존 모델 파일은 `src/providers/offline/models.json`, 실험 모델은
`scripts/whisper-mn-experimental-models.json`에 revision, 크기, SHA-256이 있다.
`--prepare`와 `--prepare-24`는 공개 FLEURS validation 음성 준비 단계로 네트워크를 사용한다.
추론 단계는 Linux libseccomp가 설치되어 있을 때 다음처럼 네트워크를 차단한다.

```sh
node scripts/bench-whisper-mn-ab.mjs /tmp/asad-turbo --prepare
node scripts/bench-whisper-mn-ab.mjs /tmp/asad-turbo --prepare-24
python3 scripts/run-asr-no-network.py node scripts/bench-whisper-mn-ab.mjs /tmp/asad-turbo --run-omni-24
node --test scripts/whisper-turbo-quality.test.mjs scripts/whisper-mn-ctc.test.mjs
```

데이터: Google FLEURS (`google/fleurs`, mn_mn, validation, CC BY 4.0).

### 현재 PR 품질 게이트와 지원 언어

후속 검증 결과 및 재현 방법은 [ASR-QUALITY.md](ASR-QUALITY.md)를 참조한다. 기존 8개 언어 목록은 모델의 구조상 지원 범위이며 실제 자동 선택 가능 언어는 asr-qualification.json의 검증 결과에 따른다. 미검증 언어에서는 직접 입력을 안내하고, 실험 CTC는 운영 경로에 포함하지 않는다.
