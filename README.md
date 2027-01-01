# Ask My Model

Ask My Model adds a natural-language question box to a Power BI report. A report user asks a question in plain language; the application uses the report's model structure to prepare a constrained query and returns an answer based on the Power BI model.

The repository contains the application source, two Power BI visual variants, server and desktop packaging tools, and the product documentation. Downloadable installers and release bundles are published under [GitHub Releases](https://github.com/Sibbu12997/AskMyModel/releases).

## Product components

- **Service** — Node.js and Express application used by the Power BI visuals. It supports the local Desktop workflow and the separately configured published-model/server workflow.
- **Server Kit** — Linux and Windows deployment packages for running the service and local AI engine on a managed machine.
- **Server Panel** — Windows application for administering a deployed server or the PC edition.
- **Power BI visuals** — two variants: one with the server address built into the visual, and one where the report author enters the address in the Format pane.
- **PC Kit** — setup and packaging for running the application on a Windows PC without a separate server.

## Repository layout

| Path | Purpose |
| --- | --- |
| `Service/Source/` | Node.js service, configuration checks and automated tests |
| `Server-Kit/Source/` | Linux server kit |
| `Server-Kit/Source-Windows/` | Windows server kit |
| `Server-Panel/Source/` | C# Windows Server Panel and control application |
| `Visual/Source/` | Power BI visual with the server address built in |
| `Visual/Source-Address/` | Power BI visual with a configurable server address |
| `PC-Kit/` | Windows PC edition |
| `Build-Tools/` | Build, packaging, test and documentation-generation tools |
| `Documentation/` | Product guides and architecture/security documentation |
| `.github/workflows/` | GitHub Actions automation |

The root-level `START-HERE.html` is the offline entry point for the documentation. `Ask-My-Model-Documentation.html` is the generated complete documentation page.

## Development prerequisites

Use the versions and platform requirements documented by the relevant component. The server-kit guides currently target Ubuntu 24.04 LTS for Linux and Windows Server 2019/2022/2025 or supported Windows 10/11 64-bit systems. The service and build documentation specify Node.js 26; the Power BI visual projects include their own lockfiles.

Install dependencies from each component directory with `npm ci`. Do not copy `node_modules` between projects.

### Service

```bash
cd Service/Source
npm ci
npm run check
npm test
```

The test runner checks that every `*.test.js` file is included in its explicit test list. Set `ASKMYMODEL_TEST_STRICT=1` to make a skipped test fail the run.

### Power BI visuals

Run these commands separately for each visual:

```bash
cd Visual/Source
npm ci
npm run lint
npm run package
```

Repeat from `Visual/Source-Address`. Packaging requires the Power BI visual toolchain installed from that project's locked dependencies.

### Linux server-kit checks

From the repository root, run:

```bash
bash Build-Tools/tools/test-server-kit.sh
```

This is a dry-run and script-validation suite for the Linux kit. The Server Panel build/test tooling is Windows-specific; use its scripts and the build instructions under `Build-Tools/` on a supported Windows environment.

## Documentation

Read `START-HERE.html` first, then the guides in `Documentation/`. The architecture and security guide describes the data flow, deployment assumptions, authentication boundaries and limitations.

Generated HTML and PDF guides are outputs of the documentation source and build scripts. Do not make isolated manual edits to generated pages: update the relevant source under `Build-Tools/guides/` or `Build-Tools/docs/`, then regenerate the guides using the documented build process. The main guide generator is:

```bash
python Build-Tools/guides/build-guides.py
```

PDF generation additionally requires a supported browser and the dependencies described by the build tools.

## Releases and version labels

Use the GitHub Releases page for packaged downloads and their published checksums. The GitHub release tag identifies a repository release; component package versions and the server-kit/Server Panel versions identify separately versioned parts of the product. Do not assume these labels are interchangeable. The generated setup guides read their kit and panel versions from the documentation build sources.

## Security

Do not expose the service or Ollama listener ports directly to an untrusted network. See [SECURITY.md](SECURITY.md) and the architecture/security guide before deploying beyond a local development machine. Never commit credentials, environment files, customer data, PBIX files or unredacted model metadata.

## Contributing

Bug reports and focused pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a change, and use [SECURITY.md](SECURITY.md) for vulnerability reports rather than public issues.
