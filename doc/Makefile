MANUAL := agent-cat
SOURCE := $(MANUAL).texi
BUILD_DIR := build
MAKEINFO ?= makeinfo
PYTHON ?= python3

.PHONY: all info html check clean

all: info html

info: $(BUILD_DIR)/$(MANUAL).info

html: $(BUILD_DIR)/$(MANUAL).html

$(BUILD_DIR):
	mkdir -p $@

$(BUILD_DIR)/$(MANUAL).info: $(SOURCE) | $(BUILD_DIR)
	$(MAKEINFO) --no-split --output=$@ $<

$(BUILD_DIR)/$(MANUAL).html: $(SOURCE) | $(BUILD_DIR)
	$(MAKEINFO) --html --no-split --output=$@ $<

# Build both forms of the manual without a warning, and check its prose.
check:
	@set -eu; \
	tmp=$$(mktemp -d); \
	trap 'rm -rf "$$tmp"' EXIT HUP INT TERM; \
	$(MAKEINFO) --no-split --output="$$tmp/$(MANUAL).info" "$(SOURCE)" 2>"$$tmp/info.err"; \
	test ! -s "$$tmp/info.err" || { cat "$$tmp/info.err" >&2; exit 1; }; \
	$(MAKEINFO) --html --no-split --output="$$tmp/$(MANUAL).html" "$(SOURCE)" 2>"$$tmp/html.err"; \
	test ! -s "$$tmp/html.err" || { cat "$$tmp/html.err" >&2; exit 1; }
	$(PYTHON) check-prose.py

clean:
	rm -rf $(BUILD_DIR)
