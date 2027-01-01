# Contributing to Ask My Model

Thanks for helping improve Ask My Model. Focused bug reports and pull requests are welcome.

## Before opening an issue

- Search existing issues for the same problem.
- Include relevant Power BI Desktop/Service, Node.js, visual, Server Panel, operating-system and Ollama versions.
- Include the exact question, sanitized error text and reproducible steps.
- Never attach a PBIX, exported model metadata, credentials, customer data or private prompts. Remove business names and values from logs and screenshots.

## Pull requests

1. Fork the repository and create a focused feature or fix branch.
2. Keep changes small and explain the user-visible effect.
3. Do not commit `node_modules`, generated model metadata, PBIX files, secrets, local logs, installers or temporary build output unless the change explicitly concerns a tracked release artifact.
4. Keep generated documentation in sync by updating its source under `Build-Tools/guides/` or `Build-Tools/docs/` and using the documented generator. Avoid editing generated HTML in isolation.
5. Run the checks relevant to the files you changed:

   **Service**
   ```bash
   cd Service/Source
   npm ci
   npm run check
   npm test
   ```

   **Power BI visuals** (run in both `Visual/Source` and `Visual/Source-Address`)
   ```bash
   npm ci
   npm run lint
   npm run package
   ```

   **Linux server kit** (from the repository root)
   ```bash
   bash Build-Tools/tools/test-server-kit.sh
   ```

   **Server Panel and Windows kit**: use the Windows-specific build and test scripts under `Build-Tools/tools/` on a supported Windows environment. The panel test script is not a Linux CI test.
6. Describe the checks you ran, their results and any environment limitations.
7. Open a pull request against `main` and link related issues.

By submitting a contribution, you agree that it may be distributed under this repository's MIT License.
