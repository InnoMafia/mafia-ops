API_DIR ?= ../mafia-api
BUF ?= buf
MAFIA_PORT ?= 8787
MAFIA_BASE_URL ?= http://127.0.0.1:$(MAFIA_PORT)

MAFIA_WSL ?= $(if $(WSL_DISTRO_NAME),1,0)
ifeq ($(MAFIA_WSL),1)
export COMPOSE_FILE ?= compose.yaml:compose.wsl.yaml
export MAFIA_WEB_PORT ?= $(shell expr $(MAFIA_PORT) + 10000)
endif

.PHONY: check dev down smoke grpc-status e2e

check:
	docker compose config --quiet

dev: check
	@umask 077; test -s .admin-token || openssl rand -hex 24 > .admin-token
	@MAFIA_ADMIN_TOKEN="$${MAFIA_ADMIN_TOKEN:-$$(cat .admin-token)}" docker compose up -d --build --wait --wait-timeout 90
	$(MAKE) smoke

down:
	docker compose down

smoke:
	curl --noproxy '*' --fail --silent --show-error --retry 12 --retry-all-errors --retry-delay 1 --max-time 3 "$(MAFIA_BASE_URL)/readyz"
	curl --noproxy '*' --fail --silent --show-error "$(MAFIA_BASE_URL)/api/v1/status"

grpc-status:
	@$(BUF) curl --reflect=false --schema "$(API_DIR)" --protocol grpc --timeout 10s "$(MAFIA_BASE_URL)/mafia.platform.v1.PlatformService/GetServiceStatus"

e2e:
	MAFIA_BASE_URL="$(MAFIA_BASE_URL)" pnpm exec playwright test
