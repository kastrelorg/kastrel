# Contributing

Bug reports, questions and small fixes are welcome. For anything larger, open an issue first, so nobody writes something twice.

Found a security problem? Not here, please: [SECURITY.md](SECURITY.md).

## Set up

```sh
pnpm install
pnpm --filter @kastrel/web dev     # http://localhost:3000/app
```

Node 22.18 or newer runs the TypeScript sources as they are, so there is no build step outside `apps/web`. No key is needed to start.

## Before you send it

```sh
pnpm test
pnpm typecheck
git ls-files -ci --exclude-standard     # must print nothing
```

The same three run on every push, and a production build with them. If you touched a contract, run these as well:

```sh
pnpm --filter @kastrel/chain attack
pnpm --filter @kastrel/chain simulate
```

## How we write code

- **One pull request, one thing.** The title says what changes for the person using it: `fix(web): the stats page fits a phone`.
- **A bug fix comes with a test** that fails without it.
- **Errors are shown, never turned into an empty list.** Someone with money in a wallet must not read that they have none.
- **Limits live in code, not in the prompt.** The model proposes. `packages/agent/src/policy.ts` decides.
- **The agent gets no tool that withdraws, sends or exports a key.** A test fails if one is added.
- **Comments say why,** in a line or two, where the code cannot.
- **Motion runs on `transform` and `opacity`,** so it stays smooth on a cheap phone.
- **No new dependency** where a few lines do.

`.gitignore` is a list of what may be tracked, not of what may not. A new file at the top level, or a new package, has to be named there.

## Numbers

Do not write that a setup, a filter or the agent makes money unless [the backtest](docs/BACKTEST.md) shows it. So far it does not.

## License

What you send in comes under the repository's [license](LICENSE).
