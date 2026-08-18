.PHONY: setup test lint typecheck check demo clean

VENV := .venv
PY   := $(VENV)/bin/python

setup:
	python3 -m venv $(VENV)
	$(PY) -m pip install --upgrade pip
	$(PY) -m pip install -e ".[dev]"

test:
	$(PY) -m pytest

lint:
	$(PY) -m ruff check src tests
	$(PY) -m ruff format --check src tests

typecheck:
	$(PY) -m mypy

check: lint typecheck test

# Generate a synthetic dataset and run the full harness end-to-end.
# Proves the pipeline works before any real data exists. Never uses real faces.
demo:
	$(PY) -m facemark_eval.cli synth --out data/synthetic --students 50 --seed 7
	$(PY) -m facemark_eval.cli run --dataset data/synthetic --out reports/synthetic.md
	@echo "\nReport written to reports/synthetic.md"

clean:
	rm -rf $(VENV) .pytest_cache .ruff_cache .mypy_cache **/__pycache__
