# Security policy

## Reporting a vulnerability

Please do not report security vulnerabilities in public issues or pull requests. Use GitHub's private vulnerability reporting for this repository, if enabled, or contact the maintainers through the repository owner's GitHub profile.

Include the affected release or commit, the component and deployment mode, impact, and concise reproduction steps. Do not include real credentials, PBIX files, customer data, private prompts or unredacted model metadata.

## Deployment and network boundaries

Ask My Model can be used in more than one deployment mode. The security boundary depends on which mode is configured; do not treat the local Desktop bridge and a managed server deployment as the same exposure model.

- **Local Desktop use:** keep the local service bound to loopback. Do not make a development bridge reachable from a LAN, reverse proxy or public internet.
- **Managed Linux/Windows server:** follow the matching Server Kit and architecture/security guide. The AI service and Ollama are intended to listen on loopback on the server; do not expose their internal service ports directly to clients or the public internet. Use the supported HTTPS address and access controls described by the deployment guide.
- **Power BI access:** use the supported authentication flow for the selected mode. Do not disable identity checks or substitute an administrator's credentials for the report user's identity.
- **Server administration:** keep Server Panel keys, approval material, service configuration and tunnel credentials private. Grant administrative access only to trusted operators and protect the host using its operating-system security controls.

A loopback listener is not, by itself, a complete deployment security review. Reverse proxies, tunnels, firewall rules, host accounts, Microsoft Entra configuration, Power BI permissions and operational access all affect the effective security boundary.

## Handling sensitive information

Never commit secrets, production environment files, access keys, tunnel tokens, customer data, PBIX files or unredacted model metadata. Sanitize logs and screenshots before sharing them. Do not publish internal service ports as a workaround for a connectivity issue.

For deployment-specific controls and known limitations, read the architecture and security guide shipped with the corresponding release.
