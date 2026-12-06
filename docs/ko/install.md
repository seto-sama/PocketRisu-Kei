<p align="center">
  <a href="../en/install.md">English</a> | <strong>한국어</strong> | <a href="../de/install.md">Deutsch</a> | <a href="../cn/install.md">简体中文</a> | <a href="../es/install.md">Español</a> | <a href="../vi/install.md">Tiếng Việt</a> | <a href="../zh-Hant/install.md">繁體中文</a>
</p>

# 설치 가이드

PocketKei를 설치하는 방법은 두 가지가 있습니다.

- [1. Docker](#1-docker) — 컨테이너 환경.
- [2. Git Clone](#2-git-clone) — 소스를 받아 직접 빌드.


## 시스템 요구사항

| 항목        | 최소         | 권장                  |
| ----------- | ------------ | --------------------- |
| **CPU**     | 1코어        | 2코어 이상            |
| **RAM**     | 1GB (실행만) | 4GB 이상 (빌드 포함)  |
| **디스크**  | 1GB          | 2GB 이상              |
| **Node.js** | 24.22.1+ (24.x) / 26.12.1+ (26.x) | (Docker는 불필요) |

Docker는 빌드 과정이 없어 RAM 1GB로 동작합니다. 직접 빌드(Git Clone)할 경우 빌드 중 메모리 사용량이 높아 4GB 이상을 권장합니다.


---

## 1. Docker

Docker / Docker Desktop이 설치된 환경에서 동작합니다.

### Docker 설치

- **Windows / macOS**: [Docker Desktop](https://www.docker.com/products/docker-desktop/) 다운로드 후 설치
- **Linux**:
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```

### 실행

```bash
curl -L https://raw.githubusercontent.com/seto-sama/PocketRisu-Kei/main/docker-compose.yml -o docker-compose.yml
docker compose up -d
```

브라우저에서 `http://localhost:6001`로 접속됩니다.

처음 실행할 때는 비밀번호가 없으므로 `docker compose logs`에 출력된 일회용 `http://localhost:6001/#setup=…` 링크로 접속해 비밀번호를 정합니다.

### 업데이트

**2.4.0 이하에서 이후 버전으로 처음 업데이트한다면 아래 이전 절차를 먼저 진행하세요.** 이후 업데이트는 다음 명령만 사용하면 됩니다.

```bash
docker compose pull && docker compose up -d
```

#### 2.4.0 이하에서 최초 업데이트

기본 Docker 설정 기준입니다. **기존 컨테이너를 삭제하거나 재생성하기 전에 백업 파일을 꺼내야 합니다.**

| 대상 | 이전 위치 | 이후 보존 위치 |
|---|---|---|
| 서버 백업 파일 | `/app/backups` | `/app/save/backups` (`pocketrisu-kei_save` 볼륨) |
| HTTPS용 인증서 | `/app/server/ssl/certificate` | 같은 경로 (`pocketrisu-kei_certificates` 볼륨) |

먼저 최신 `docker-compose.yml`의 인증서 볼륨 설정을 반영합니다. HTTPS를 사용했다면 아래 `# docker cp` 두 줄도 주석을 풀고 실행하세요.

```bash
# 1. 기존 파일 꺼내기
docker compose stop risuai &&
mkdir -p ./backups/pre-update &&
docker cp pocketrisu-kei:/app/backups ./backups/pre-update/ &&
# docker cp pocketrisu-kei:/app/server/ssl/certificate ./backups/pre-update/ &&

# 2. 새 컨테이너 생성
docker compose pull &&
docker compose create --force-recreate risuai &&

# 3. 파일 복원 후 시작
docker cp ./backups/pre-update/backups pocketrisu-kei:/app/save/ &&
# docker cp ./backups/pre-update/certificate pocketrisu-kei:/app/server/ssl/ &&
docker compose start risuai
```

백업 폴더가 없으면 백업을 복사하는 두 줄은 생략합니다. 별도 백업 경로를 설정했다면 실제 경로에 맞춰 복사하고, 그 경로도 저장 볼륨으로 보존해야 합니다.

### 데이터 위치

채팅·캐릭터와 기본 서버 백업은 `pocketrisu-kei_save` 볼륨에, 직접 HTTPS용 인증서는 `pocketrisu-kei_certificates` 볼륨에 저장됩니다.


---

## 2. Git Clone

소스 코드를 받아 직접 빌드합니다.

Node.js 24.x(24.22.1 이상) 또는 26.x(26.12.1 이상)가 필요합니다:

```bash
node --version
# v24.22.1 이상(24.x) 또는 v26.12.1 이상(26.x)
```

Node.js가 없다면 [Node.js 공식 사이트](https://nodejs.org/)에서 설치합니다.

```bash
git clone https://github.com/seto-sama/PocketRisu-Kei.git
cd PocketRisu-Kei
pnpm install
pnpm build
pnpm runserver
```

브라우저에서 `http://localhost:6001`로 접속.

처음 실행할 때는 비밀번호가 없으므로 서버 로그에 출력된 일회용 `http://localhost:6001/#setup=…` 링크로 접속해 비밀번호를 정합니다.

### 업데이트

```bash
git pull
pnpm install
pnpm build
# 서버 재시작
pnpm runserver
```

### 디버그 로그

`pnpm runserver` 대신 `pnpm debug`로 실행하면 서버 진단과 브라우저 디버그 로그, 채팅 저장 상세 진단이 함께 켜집니다. 서버를 재시작한 뒤 브라우저도 새로고침하세요. 브라우저 개발자 도구에서 **Verbose(상세)** 콘솔 수준을 켜면 로그를 볼 수 있습니다. 디버그 메시지는 시스템 로그 DB에 저장되지 않습니다.

개발 모드는 `pnpm dev`, 디버그 로그도 보려면 `pnpm debug dev`로 실행하세요. 개발 모드만으로는 디버그 로그가 켜지지 않습니다.

디버그 명령들은 Node의 `NODE_DEBUG=pocketrisu` 설정을 켭니다. 빌드된 앱도 재빌드 없이 `NODE_DEBUG=pocketrisu pnpm runserver`로 로그를 켤 수 있습니다.

개발 패널은 별도로 유지됩니다. 브라우저 콘솔에서 다음을 실행하면 켜집니다.

```js
localStorage.setItem('risu-dev-panel', '1')
location.reload()
```

### 로컬 폰트

폰트 파일은 저장소에 포함하지 않습니다. 사용 권한이 있는 폰트를 직접 포함하려면:

1. `.woff2`, `.woff`, `.ttf`, `.otf` 파일을 `public/assets/fonts/`에 넣습니다.
2. `pnpm build`를 다시 실행합니다.
3. 폰트 설정에서 **Custom**을 선택하고 입력 추천 목록에서 감지된 family를 선택합니다. Weight variable 폰트라면 `SUIT Variable 700`처럼 뒤에 숫자 weight를 붙입니다.

Weight variable 폰트는 원본 family 이름과 파일에 포함된 weight 범위를 그대로 사용하므로 `SUIT Variable 475` 같은 중간값도 사용할 수 있습니다. Static 폰트라면 `Regular`, `Thin` 등의 접미사를 포함한 원본 family 이름을 선택합니다. `public/assets/fonts/` 아래의 폰트 파일은 Git에서 무시되며 해당 빌드 환경에만 남습니다.


---

← [README로 돌아가기](./README.md)
