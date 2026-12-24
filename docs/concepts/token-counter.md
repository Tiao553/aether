# Token counting

Every limit in Aether is a number of tokens. But the number depends on who counts.

![The same log line counted twice: 16 tokens with Aether's weights, 12 with OpenAI's tokenizer](../assets/scene-one-line-two-counts.svg)

This is the error from the failing test in the session. A real tokenizer looks each piece up in a large table. Aether has no table. It walks the text once, gives each kind of piece a fixed weight, and multiplies by a factor for the model family.

The result is an estimate. It is also the same estimate on every machine, every time.

## Why not count exactly?

| Option | The catch | Start and count once |
| :--- | :--- | ---: |
| Ask the provider's API | Needs a network and a key, and the answer can change | Not measured |
| Ship OpenAI's tokenizer | Exact only for OpenAI models, and each command loads the table again | 198 to 498 ms |
| **Estimate, as Aether does** | Not exact | **61 ms** |

The times are medians of five runs on one Windows computer, for `gpt-tokenizer` and `js-tiktoken`. A command that runs on every turn pays this each time.

## How wrong is it?

Too high is safe: you lose a little room. Too low is the dangerous side, because the window can overflow. So the weights lean high.

![Dot plot of 36 samples: 5 under-counted, 1 exact, 30 over-counted, with two far to the right at +44% and +92%](../assets/chart-token-error.svg)

Look at the left of the line first. Five samples are too low, and none by more than 8%. The grey dot is exact. The two far to the right are the price: text in Chinese, Japanese and Korean, and tool schemas, look much bigger than they are.

| Model family | Factor | Average error | Lowest |
| :--- | ---: | ---: | ---: |
| GPT-4o and newer | 1.05 | +11.6% | -7.6% |
| GPT-4, GPT-3.5 | 1.08 | +11.6% | -12.4% |
| Claude | 1.12 | +15.7% | -9.3% |
| Gemini | 1.10 | +16.9% | -3.3% |
| Any other model | 1.15 | +22.2% | +0.9% |

!!! warning "Claude and Gemini are compared with OpenAI's tokenizers"
    Their own tokenizers are not in the test, so read those rows as approximations. The last row is measured the same way.

## What this means for you

- **Keep `lacuna_ratio` at 0.15 or more.** The empty space then covers the worst under-count measured here, -12.4%. The minimum allowed, 0.05, does not.
- **Leave more room for Portuguese on Claude and GPT-4.** Both of their lowest results come from Portuguese text.
- **Do not use these numbers for billing.** The provider's count is the one you pay for.

To repeat the measurement, run `npm run calibrate:tokens` in the repository. The corpus has 36 samples from 18 kinds of text. [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) has the full tables, in Portuguese.

**Next:** [where the tokens go](layers-and-budget.md), or [how the code is organized](architecture.md).
