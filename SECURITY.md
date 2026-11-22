# Security

Run this stdio process under an account that can access the configured 9Router instance. Use HTTPS for a remote gateway carrying a key. Set credentials through the MCP host's process environment or secret store and restrict available tools with `NINEROUTER_TOOLS` when appropriate.

The adapter uses fixed routes and does not follow gateway redirects. It checks common URL reference fields for embedded credentials and obvious local destinations. The selected upstream provider or 9Router may resolve URLs and follow redirects outside this process. Enforce DNS, redirect and outbound network controls at the component that makes those requests. Treat fetched text, returned URLs, provider output, and media as untrusted.

Some tool calls may incur charges. A cancelled or timed-out local request can already have reached the provider. Check the operation's state before resubmitting.

For vulnerabilities, contact the repository maintainer privately through GitHub security advisories when enabled. Omit credentials, private URLs, and production data from reports.
