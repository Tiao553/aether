# Aether CTX Fixture Guide

This markdown document validates zero-WASM structural fallback in `ctx_treesitter`.

## Architecture

| Layer | Trust Level | Notes |
| --- | --- | --- |
| L0 | Trusted | Inviolable required rules |
| L3 | Untrusted | Bounded repository slices |

## Operations

Run `aether ctx read` with strict root containment and deterministic Git freshness.
