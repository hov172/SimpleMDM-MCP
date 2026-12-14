# Connect Claude Desktop to your Fly server

Step by step setup of the SimpleMDM server on Fly.io as a **custom connector** in Claude
Desktop. No config file and no Node.js. For other clients see [`fly-connect.md`](fly-connect.md).

**You need:**

- Your server URL: `https://<app>.fly.dev/mcp` (the `/mcp` at the end matters).
- Your personal token. The person who runs the server creates it for you on the admin page
  (see [`fly-deploy.md`](fly-deploy.md)). Treat it like a password.

> The screenshots were taken in the claude.ai web app, which uses the same dialogs as Desktop.
> The server URL and connector name in them are placeholders, the token is a dummy, and other
> connectors and chats are hidden.

## 1. Open the connector list

In Claude Desktop open **Customize > Connectors**. In newer versions and on claude.ai the page is
called **Plugins** (your connectors and skills are listed together there).

![The Plugins page with the Add button](images/desktop-01-connectors.png)

## 2. Add a custom connector

Click **Add** (or **+ Add**), then **Add custom connector**. The same menu also offers Upload
plugin, Create a plugin, Create with Claude and Add marketplace; ignore those.

![The Add menu with Add custom connector](images/desktop-02-add-custom.png)

## 3. Enter the server URL

Type `https://<app>.fly.dev/mcp` and click **Continue**. Claude checks the server, fills in a
name from the URL (you can change it), and picks the sign-in method for you.

![Server URL](images/desktop-03-url.png)

## 4. Choose the API key sign-in

The dialog should already show **Sign-in method: API key** with a **Detected** tag. If not,
choose **API key**. Then:

1. Paste only your token. Do **not** type the word `Bearer`, and leave out quotes, spaces and
   line breaks.
2. Set **Send as** to **Authorization: Bearer**. Claude adds the word `Bearer` for you. It is the default.

![API key sign-in (dummy token)](images/desktop-04-api-key.png)

## 5. Add it

Click **Add**. The connector appears in your list.

![The connector in the list](images/desktop-05-added.png)

## 6. Turn it on in a chat

In a chat click **+** (lower left), open **Connectors** (under **Plugins** in newer versions), and
switch the connector on. Then ask:

> How many devices are enrolled in SimpleMDM?

![The connector toggle in a chat](images/desktop-06-toggle.png)

If answers show codes like `user-7f3a09bc` where you expect names, the server owner turned on hiding usernames. That is intended: the same person always has the same code, and the report files you download keep the real names. See [Hiding usernames from the AI](hide-usernames.md).

## If it does not connect

| What you see | Cause | Fix |
|---|---|---|
| "Couldn't reach ... MCP" and a reference starting `ofid_` | Almost always a **wrong token**. The server is reachable, but it rejected the token. | Remove the connector and add it again with the right token (step 4). There is no edit option, only remove. |
| It works after a retry | The Fly machine was asleep. The first request after idle takes several seconds to wake it. | Retry. Nothing to fix. |
| "too many open sessions for this token" (429) | One token may hold 8 open sessions; each client window or reconnect is one. | Close unused clients and wait up to about 35 minutes for stale ones to expire, or ask the owner to re-create your account. |
| No **API key** option | An older Claude Desktop. | Update Desktop, or use the `mcp-remote` fallback in [`fly-connect.md`](fly-connect.md). |
| Cannot add a second connector | The Free plan allows one custom connector. | Remove the other one, or use a paid plan. |

The server operator can confirm it from the Fly logs: a rejected token logs
`MCP auth failed ... on POST /mcp`, and a good one logs `MCP session opened by "<your name>"`.

Do not confuse this with the **Local MCP servers** list (Settings > Developer). A local
`simplemdm` (or older `simplemdm`) entry there that says "Failed" is the Docker version and has nothing to do with
this connector.

## Retaking the screenshots

The images are in `images/`. If the UI changes and you retake them:

- **Never capture a real token, your real app name, or other connectors and chats.** Use a
  placeholder URL such as `https://your-app.fly.dev/mcp`, a dummy token such as `xxxxxxxx`, and
  hide everything else before you crop.
- Crop to the dialog or menu and keep the width under about 1200 px.
