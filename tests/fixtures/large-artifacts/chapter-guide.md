# Manual de Arquitetura Aether

Introdução geral do sistema determinístico local-first.

## Capítulo 1: Camadas de Contexto

Separação formal entre L0, L1, L2 e L3 para controle de prefixo.

## Capítulo 2: Orçamento Proporcional

O cálculo evita dupla contagem de output_reserve e framing overhead.

## Capítulo 3: Tabela de Perfis

| Perfil | Input Limit | Lacuna |
| --- | --- | --- |
| 32k | 32768 | 0.25 |
| 128k | 131072 | 0.25 |
| 200k | 200000 | 0.25 |
| 1M | 1000000 | 0.25 |

## Capítulo 4: Reconciliação Transacional

Reconciliação pura cobre 7 estados incluindo revogação e invalidação transitiva de dependentes.
Toda mutação ocorre em transação BEGIN IMMEDIATE com CAS.
