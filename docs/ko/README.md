<p align="center">
  <img src="../../assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  PocketRisu를 기반으로 기능과 사용성을 확장한 셀프 호스팅 AI 롤플레잉 채팅 프론트엔드
</p>

<p align="center">
  <a href="../../README.md">English</a> | <strong>한국어</strong> | <a href="../de/README.md">Deutsch</a> | <a href="../cn/README.md">简体中文</a> | <a href="../es/README.md">Español</a> | <a href="../vi/README.md">Tiếng Việt</a> | <a href="../zh-Hant/README.md">繁體中文</a>
</p>

> [!CAUTION]
> **이 프로젝트는 nightly 빌드입니다.** 기능과 데이터 구조가 예고 없이 바뀌거나 일부 기능이 정상적으로 작동하지 않을 수 있습니다. 업데이트 전에는 반드시 백업을 만들어 주세요.

PocketRisu Kei는 [PocketRisu](https://github.com/PocketRisu/PocketRisu)의 `v1.8.1` / `63832a13`을 기준으로 개인 사용을 위해 시작한 개조판입니다. 안정판이나 공식 지원을 전제로 하지 않습니다.

프로젝트 링크: [저장소](https://github.com/seto-sama/PocketRisu-Kei) · [릴리스](https://github.com/seto-sama/PocketRisu-Kei/releases) · [이슈](https://github.com/seto-sama/PocketRisu-Kei/issues)

## 주요 기능

- `models.dev` 목록·필터와 플러그인 모델의 모델 프리셋 등록 지원.
- 프리셋·모듈을 태그로 분류. 하나의 항목에 여러 태그 지정 가능.
- 페르소나별 모듈 활성화, 프롬프트 프리셋과 하이파 설정 연동.
- 일반 모델 프리셋의 서버 생성 처리 및 연결 종료 후 생성 유지.
- 스트리밍 응답의 반복 출력 감지·중단 옵션.
- 하이파 메시지 선택·수동 요약 및 저장된 기억 검색·수정.
- 이미지 생성 전용 팝업. NAI V5, ComfyUI, 태그 자동완성, 그림체·참조 이미지 프리셋, 캐릭터별 프롬프트·위치 지정 지원.
- 삽화 모듈·SD 스튜디오용 프리셋 불러오기 및 생성 이미지의 캐릭터 에셋 등록. 감정 이미지 에셋 변환.
- 입력 번역 팝업과 번역 캐시 관리. `translate="no"` 영역을 번역에서 제외해 캐시 재사용 지원.
- 서버 드라이브에서 파일 보관·미리보기·다운로드 및 캐릭터·모듈·프리셋 불러오기. 여러 기기에서 같은 파일 사용 가능.
- Privacy Guard(종원 방지 모드)에서 지정한 캐릭터·채팅 폴더, 관련 인레이 및 서버 드라이브의 비밀 폴더 숨김.
- 내부 클립보드 KeiBoard 추가. 복사 기록 보관·고정 지원.
- CBS 팝업 에디터의 중첩 강조·자동완성·찾아 바꾸기와 정규식 편집·활성화 UI 정리.
- 요청 미리보기에서 프롬프트 출처 표시 및 사이드바에서 활성 로어북 확인 지원.
- 캐릭터 목록·설정 화면 개편. 사이드바 항목 표시 여부·순서와 설정 메뉴 순서 변경 지원.
- 캐릭터·채팅 간 북마크 이동, 메시지 역할 변경 및 온보딩 표시 지원.
- 메시지 부분 편집과 스크롤 처리 수정. 번역 전환·응답 편집 시 스크롤 위치 유지 개선.
- 전역 CSS, 서버에 저장한 커스텀 폰트 및 색상 팔레트 편집 지원.
- 단축키별 활성화 설정 및 모바일 여러 손가락 터치·흔들기 동작 설정.
- 일부 삭제·설정 수정 작업의 실행 취소 지원.
- 다중 기기 저장 충돌 시 선택 UI, 스냅샷·자동 백업 및 누락 에셋 복원 지원.
- 저장 구조·서버 처리·공용 UI 코드 정리. 레거시 모델·플레이그라운드 등 사용하지 않는 기능 제거.
- 그 외는 [PocketRisu](https://github.com/PocketRisu/PocketRisu)를 참고하세요.

## 문서

- [설치 가이드](./install.md)
- [RisuAI 마이그레이션 가이드](./migration.md)
- [원격 접속 가이드](./remote.md)
- [Android Termux 설치 가이드](./termux.md)

영문 문서는 [`docs/en`](../en)에서 확인할 수 있습니다.

## RisuAI 호환성

PocketRisu Kei는 RisuAI 생태계와의 호환성을 유지합니다. 기존 RisuAI 데이터와 캐릭터 카드, 모듈, 로어북, 프리셋 및 백업 파일을 가져오거나 내보낼 수 있습니다. 자세한 내용은 [마이그레이션 가이드](./migration.md)를 확인해 주세요.

## 라이선스

[GPL-3.0](../../LICENSE)
