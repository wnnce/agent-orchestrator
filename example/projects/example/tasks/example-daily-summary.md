---
name: Example Daily Summary
cron: "0 10 * * 1-5"
timezone: Asia/Shanghai
enabled: false
timeoutMs: 300000
description: Summarizes open high-priority issues and pull requests every weekday morning.
---

Perform the daily inspection of open issues and pull requests, and send a summary.

1. Use the GitHub MCP tools to list the repository's open issues and pull requests.
2. Keep the items with High or Critical priority.
3. Organize them into a short Markdown digest.
4. Call `send_notification` to send the digest to the project's notification channels.
