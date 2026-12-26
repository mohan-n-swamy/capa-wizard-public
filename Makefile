.PHONY: start

NPM_ENV := CI=1 npm_config_cache=$(CURDIR)/.npm-cache npm_config_update_notifier=false

.env:
	cp .env.example .env

api/node_modules/.deps: api/package.json
	cd api && $(NPM_ENV) npm install --no-audit --no-fund
	touch $@

start: .env api/node_modules/.deps
	node bin/capa-demo.mjs
	cd api && $(NPM_ENV) npm test
