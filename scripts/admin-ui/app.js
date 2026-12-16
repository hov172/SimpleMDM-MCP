// Admin page logic. Values are only ever set as text, never parsed as markup.
(() => {
  "use strict";

  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get("c") ?? "";
  let key = ""; // obtained by swapping the one-time code; kept only in this page's memory
  history.replaceState(null, "", location.pathname); // drop the code from the address bar and history

  const $ = id => document.getElementById(id);
  const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
  let toastTimer;

  function toast(message, isError = false) {
    const el = $("toast");
    clearTimeout(toastTimer);
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.hidden = !message;
    if (message) toastTimer = setTimeout(() => (el.hidden = true), isError ? 9000 : 4000);
  }

  function setStatus(kind, text) {
    $("status-pill").className = `pill pill-${kind}`;
    $("status-text").textContent = text;
  }

  async function api(method, path, body) {
    const response = await fetch(path, {
      method,
      headers: { "x-admin-key": key, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error ?? `Request failed (${response.status})`), { unreadable: data.unreadable === true });
    return data;
  }
  // The server's saved credentials cannot be read. Replacing them is never silent: say what it means, then retry.
  async function withRecovery(send) {
    try {
      return await send(false);
    } catch (error) {
      if (!error.unreadable) throw error;
      const ok = await askConfirm("Replace the unreadable saved key?", "The key saved on the server cannot be read (another admin token, or damaged). Saving this replaces it and keeps the old file beside it.", "Replace and save");
      if (!ok) throw new Error("Nothing was changed.");
      return send(true);
    }
  }

  // Shows that a change is being applied to Fly (it takes a few seconds), and refuses a second
  // submit while one is running. The status pill shows the label until the change finishes.
  let busy = false;
  async function working(label, task) {
    if (busy) return undefined;
    busy = true;
    document.body.setAttribute("aria-busy", "true");
    setStatus("busy", label);
    try {
      return await task();
    } finally {
      busy = false;
      document.body.removeAttribute("aria-busy");
      setStatus("ok", "Connected");
    }
  }

  async function guarded(task) {
    try {
      toast("");
      await task();
    } catch (error) {
      toast(error.message, true);
    }
  }

  function askConfirm(title, text, label) {
    const dialog = $("confirm");
    $("confirm-title").textContent = title;
    $("confirm-text").textContent = text;
    $("confirm-ok").textContent = label;
    return new Promise(resolve => {
      const finish = result => {
        dialog.close();
        $("confirm-ok").removeEventListener("click", onOk);
        $("confirm-cancel").removeEventListener("click", onCancel);
        dialog.removeEventListener("cancel", onCancel);
        resolve(result);
      };
      const onOk = () => finish(true);
      const onCancel = event => {
        event?.preventDefault?.();
        finish(false);
      };
      $("confirm-ok").addEventListener("click", onOk);
      $("confirm-cancel").addEventListener("click", onCancel);
      dialog.addEventListener("cancel", onCancel);
      dialog.showModal();
      $("confirm-cancel").focus();
    });
  }

  // Asks for the terminal PIN. The dialog cannot be dismissed; the page does nothing without it.
  function askPin(message) {
    const dialog = $("pin-dialog");
    const input = $("pin-input");
    $("pin-text").textContent = message;
    input.value = "";
    if (!dialog.open) dialog.showModal();
    input.focus();
    return new Promise(resolve => {
      const onSubmit = event => {
        event.preventDefault();
        $("pin-form").removeEventListener("submit", onSubmit);
        const pin = input.value;
        input.value = "";
        resolve(pin);
      };
      $("pin-form").addEventListener("submit", onSubmit);
    });
  }

  async function signIn() {
    $("pin-dialog").addEventListener("cancel", event => event.preventDefault());
    let message = "Type the 6-digit PIN printed in the terminal.";
    try {
      for (;;) {
        const pin = await askPin(message);
        const response = await fetch("/api/exchange", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, pin }), credentials: "omit", cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (response.ok) return body.key;
        if (response.status === 401 && body.attemptsLeft > 0) {
          message = `Wrong PIN. ${body.attemptsLeft} ${body.attemptsLeft === 1 ? "try" : "tries"} left.`;
          continue;
        }
        throw new Error(body.error ?? "Could not open the admin session.");
      }
    } finally {
      if ($("pin-dialog").open) $("pin-dialog").close();
    }
  }

  // Setup text per AI client. Built from the person's URL and token and set as plain text only.
  const SNIPPETS = {
    "claude-code": d => d.command,
    "claude-desktop": d =>
      [
        "In Claude Desktop: Customize > Connectors > + Add > Add custom connector",
        `1. URL: ${d.url}   then click Continue`,
        "2. Sign-in method: choose API key",
        `3. Key: paste only this token: ${d.token}`,
        "4. Send as: choose Authorization: Bearer from the menu (it adds the word Bearer for you), then click Add",
        "5. In a chat, use the + button (lower left) > Connectors and toggle it on",
        "Paste these into the connector form only, never into a chat.",
      ].join("\n"),
    "claude-desktop-bridge": d =>
      JSON.stringify({ mcpServers: { "simplemdm-fly": { command: "npx", args: ["-y", "mcp-remote", d.url, "--header", "Authorization:${AUTH_HEADER}"], env: { AUTH_HEADER: `Bearer ${d.token}` } } } }, null, 2),
    codex: d => `export SIMPLEMDM_FLY_TOKEN="${d.token}"\ncodex mcp add simplemdm-fly --url ${d.url} --bearer-token-env-var SIMPLEMDM_FLY_TOKEN`,
    other: d => `Transport: Streamable HTTP\nURL: ${d.url}\nHeader: Authorization: Bearer ${d.token}`,
  };

  function showSnippet() {
    const box = $("reveal");
    const details = { url: box.dataset.url ?? "", token: box.dataset.token ?? "", command: box.dataset.command ?? "" };
    $("r-snippet").textContent = (SNIPPETS[$("r-client").value] ?? SNIPPETS["claude-code"])(details);
  }

  function reveal(details) {
    $("r-url").textContent = details.url;
    $("r-token").textContent = details.token;
    $("reveal").hidden = false;
    $("reveal-empty").hidden = true;
    $("reveal").dataset.token = details.token;
    $("reveal").dataset.person = details.name;
    $("reveal").dataset.command = details.command;
    $("reveal").dataset.url = details.url;
    showSnippet();
  }

  function hideReveal() {
    $("reveal").hidden = true;
    $("reveal-empty").hidden = false;
    for (const id of ["r-url", "r-token", "r-snippet"]) $(id).textContent = "";
    delete $("reveal").dataset.token;
    delete $("reveal").dataset.person;
    delete $("reveal").dataset.command;
    delete $("reveal").dataset.url;
  }

  function renderUsers(names) {
    remember(names);
    const list = $("users");
    $("user-count").textContent = String(names.length);
    list.replaceChildren();
    if (names.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-row";
      empty.textContent = "No personal tokens yet. Create one above.";
      list.append(empty);
      return;
    }
    for (const name of names) {
      const item = document.createElement("li");
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = name.charAt(0).toUpperCase();
      const label = document.createElement("span");
      label.className = "name";
      label.textContent = name;
      const actions = document.createElement("span");
      actions.className = "row-actions";
      const show = document.createElement("button");
      show.type = "button";
      show.className = "btn btn-sm";
      show.textContent = serverAccounts ? "Reset token" : "Show";
      show.addEventListener("click", () =>
        guarded(async () => {
          if (!serverAccounts) return reveal(await api("GET", `/api/users/${encodeURIComponent(name)}`));
          if (!(await askConfirm(`Reset the token for ${name}?`, "The old token stops working now. The new one is shown once, so copy it before leaving.", "Reset"))) return;
          reveal(await working("Creating a new token…", () => api("POST", `/api/users/${encodeURIComponent(name)}/reset`, {})));
          toast(`${name} has a new token.`);
        }),
      );
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-sm btn-danger-ghost";
      remove.textContent = "Revoke";
      remove.addEventListener("click", () =>
        guarded(async () => {
          if (!(await askConfirm(`Revoke ${name}?`, serverAccounts ? "Their client stops working and their live sessions end." : "Their client stops working and the app restarts, ending live sessions.", "Revoke"))) return;
          await working("Revoking and applying to Fly…", () => api("DELETE", `/api/users/${encodeURIComponent(name)}`));
          hideReveal();
          await refreshUsers();
          toast(`${name} revoked.`);
        }),
      );
      actions.append(show, remove);
      item.append(avatar, label, actions);
      list.append(item);
    }
  }

  // Picks up people added or removed outside this page (for example with fly-users.sh).
  let byUrl = false; // connected to a server by address (Docker), not to a Fly app: the key is saved on the server and applies at its next restart
  let serverAccounts = false; // set from /api/status: the server keeps the list and tokens show once
  const POLL_MS = 10_000;
  let knownUsers = "";
  const remember = names => (knownUsers = names.join("\n"));
  // Read-only view of what the server is running (URL mode). Built with textContent only.
  const dash = "\u2014";
  const yesNo = v => (v ? "on" : "off");
  const listOr = v => (v ? v : "none set");
  function settingsGroups(info) {
    const e = info.effective;
    if (!e) {
      // An older server reports only the environment values, with null for "not set".
      return [["Set in the environment", Object.entries(info.settings).map(([k, v]) => [k, v ?? "not set", v === null])]];
    }
    const lim = e.limits ?? {}, tools = e.tools ?? {}, ret = e.retention ?? {}, safe = e.writeSafety ?? {}, int = e.integrations ?? {}, live = e.live ?? {};
    const rows = (list) => list.filter(r => r[1] !== undefined);
    return [
      ["Server", rows([["Version", e.version ?? dash], ["Open sessions", live.openSessions], ["People", live.people], ["Reports folder", e.reportsDir]])],
      ["Tools", rows([["Exposed", tools.total ? `${tools.exposed} of ${tools.total}` : dash], ["Allow-list", listOr(tools.allow), !tools.allow], ["Deny-list", listOr(tools.deny), !tools.deny]])],
      ["Limits", rows([["Requests per minute per person", lim.ratePerMinute], ["Failed sign-ins per minute per address", lim.authFailPerMinute], ["Sessions in total", lim.maxSessions], ["Sessions per person", lim.maxSessionsPerToken], ["Idle session expires", lim.idleMinutes === undefined ? undefined : `${lim.idleMinutes} min`], ["Largest request", lim.maxBodyMiB === undefined ? undefined : `${lim.maxBodyMiB} MiB`]])],
      ["Reports", rows([["Delete folders older than", ret.maxAgeDays === undefined ? undefined : ret.maxAgeDays === 0 ? "never" : `${ret.maxAgeDays} days`], ["Always keep newest of each kind", ret.keepLatest]])],
      ["Write safety", rows([["Confirm mode", safe.confirmMode === undefined ? undefined : yesNo(safe.confirmMode)], ["Audit log folder", safe.auditDir]])],
      ["Credentials saved here", e.credentials ? rows([["Saved", e.credentials.unreadable ? "UNREADABLE (saved under another admin token, or damaged). The running server keeps the key it already loaded until it restarts; after a restart SimpleMDM stays OFF until you save a new one. The old file is kept." : e.credentials.saved.length ? e.credentials.saved.join(", ") : "none"], ["Restart to apply", yesNo(e.credentials.pendingRestart)]]) : []],
      ["Connected to", rows([["SimpleMDM", int.simplemdm === undefined ? undefined : int.simplemdm ? "configured" : "not configured"], ["MunkiReport", int.munkireport === undefined ? undefined : int.munkireport ? "configured" : "not configured"]])],
    ];
  }
  async function refreshServer() {
    const body = $("server-body");
    try {
      const info = await api("GET", "/api/server-settings");
      body.replaceChildren(...settingsGroups(info).map(([title, rows]) => {
        const group = document.createElement("div");
        group.className = "settings-group";
        const h = document.createElement("h4");
        h.textContent = title;
        const dl = document.createElement("dl");
        for (const [label, value, isDefault] of rows) {
          const dt = document.createElement("dt");
          dt.textContent = label;
          const dd = document.createElement("dd");
          dd.textContent = String(value);
          if (isDefault) dd.className = "is-default";
          dl.append(dt, dd);
        }
        group.append(h, dl);
        return group;
      }));
    } catch (error) {
      body.textContent = error.message;
    }
  }
  async function pollUsers() {
    if (document.hidden || !key || busy) return;
    try {
      const { users } = await api("GET", "/api/users");
      if (users.join("\n") === knownUsers) return;
      renderUsers(users);
      const shown = $("reveal").hidden ? undefined : $("reveal").dataset.person;
      if (shown && !users.includes(shown)) hideReveal();
      setStatus("ok", "Connected");
    } catch {
      setStatus("err", "Not connected"); // the admin UI stopped, or the key is gone
    }
  }
  setInterval(pollUsers, POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void pollUsers();
  });

  async function refreshUsers() {
    renderUsers((await api("GET", "/api/users")).users);
  }

  const toLines = text => text.split("\n").map(line => line.trim()).filter(Boolean);

  function updateCounts() {
    $("allow-count").textContent = String(toLines($("allow-list").value).length);
    $("deny-count").textContent = String(toLines($("deny-list").value).length);
  }

  function renderTools(tools) {
    $("allow-list").value = tools.allow.join("\n");
    $("deny-list").value = tools.deny.join("\n");
    $("tools-source").textContent = tools.source === "saved" ? "Using your saved lists" : "Using fly.toml defaults";
    updateCounts();
  }

  function renderUsersFile(path, canBrowse, canLoad) {
    $("users-file").textContent = `In use: ${path}`;
    $("users-file-input").value = path;
    $("users-file-browse").hidden = !canBrowse;
    $("users-file-load").hidden = !canLoad;
  }

  function renderIdle(idle) {
    $("idle-minutes").min = String(idle.min);
    $("idle-minutes").max = String(idle.max);
    $("idle-minutes").value = String(idle.minutes);
    $("idle-source").textContent = `Closes after ${idle.minutes} min idle`;
  }
  function renderLimits(limits) {
    $("limit-rate").value = String(limits.rate);
    $("limit-authfail").value = String(limits.authFail);
    $("limits-source").textContent = limits.source === "saved" ? "Using your saved limits" : `Using defaults (${limits.defaults.rate} and ${limits.defaults.authFail})`;
    const c = limits.concurrency;
    $("limits-concurrency").textContent = c
      ? `Per machine, set in fly.toml (change it there and redeploy): ${c.soft} requests at a time is the soft limit, ${c.hard} the hard limit.`
      : "No concurrency limit is set in fly.toml.";
  }

  let hideKeyValue = "";
  let hideFilesOn = false;
  function renderHide(state) {
    $("hide-status").textContent = state.enabled ? "On" : state.keySet ? "Off (a key is saved)" : "Off";
    $("hide-toggle").textContent = state.enabled ? "Turn off" : "Turn on";
    $("hide-new-key").hidden = !state.keySet;
    $("hide-files-status").textContent = state.files ? "Codes in files" : "Real names in files";
    $("hide-files-toggle").textContent = state.files ? "Turn off" : "Turn on";
    $("hide-files-toggle").disabled = !state.enabled && !state.files;
    hideFilesOn = Boolean(state.files);
    hideKeyValue = state.newKey ?? "";
    $("hide-key-value").textContent = hideKeyValue;
    $("hide-key-reveal").hidden = !hideKeyValue;
  }

  const MB = 1024 * 1024;
  function formatBytes(n) {
    if (n >= 1024 * MB) return `${(n / (1024 * MB)).toFixed(1)} GB`;
    if (n >= MB) return `${(n / MB).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(n / 1024))} KB`;
  }
  function ageText(iso) {
    const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
    return days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  }
  function textButton(label, className, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  // Saves a downloaded file through the browser: the bytes are fetched with the admin key (a plain
  // link could not send it) and handed to a temporary object URL.
  async function saveDownload(folder, path) {
    const response = await fetch(`/api/storage/file?folder=${encodeURIComponent(folder)}&path=${encodeURIComponent(path)}`, { headers: { "x-admin-key": key }, credentials: "omit", cache: "no-store" });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `Download failed (${response.status})`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = path.split("/").pop();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // Export: the signed copy is fetched with the admin key and saved through a temporary object URL.
  async function exportAccounts() {
    const bundle = await api("GET", "/api/accounts/export");
    const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `simplemdm-people-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast(`Exported ${bundle.accounts.length} people. Keep the file private.`);
  }

  async function importAccounts(file) {
    let bundle;
    try {
      bundle = JSON.parse(await file.text());
    } catch {
      throw new Error("That file is not valid JSON.");
    }
    if (!(await askConfirm("Import people?", `Adds the people in ${file.name} who are not on the server yet. Nobody already there is changed. Anyone you revoked since this file was made comes back with their old token, so use a recent export.`, "Import"))) return;
    const result = await working("Importing…", () => api("POST", "/api/accounts/import", bundle));
    if (!result) return;
    await refreshUsers();
    toast(`Imported ${result.added.length}; ${result.skipped.length} already there.`);
  }

  $("export-accounts").addEventListener("click", () => guarded(exportAccounts));
  $("import-accounts").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", event => {
    const [file] = event.target.files;
    event.target.value = ""; // so choosing the same file again still fires
    if (file) guarded(() => importAccounts(file));
  });

  async function toggleFiles(item, folder) {
    const existing = item.nextElementSibling;
    if (existing && existing.classList.contains("file-group")) {
      while (item.nextElementSibling?.classList.contains("file-row")) item.nextElementSibling.remove();
      existing.remove();
      return;
    }
    const { files } = await working("Listing files…", () => api("GET", `/api/storage/files?folder=${encodeURIComponent(folder)}`));
    const marker = document.createElement("li");
    marker.className = "file-group file-row detail";
    marker.textContent = files.length === 0 ? "No downloadable files in this folder." : `${files.length} file${files.length === 1 ? "" : "s"}`;
    item.after(marker);
    let anchor = marker;
    for (const file of files) {
      const row = document.createElement("li");
      row.className = "file-row";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = file.path;
      const size = document.createElement("span");
      size.className = "detail";
      size.textContent = formatBytes(file.bytes);
      const actions = document.createElement("span");
      actions.className = "row-actions";
      actions.append(textButton("Download", "btn btn-sm", () => guarded(() => working("Downloading…", () => saveDownload(folder, file.path)))));
      row.append(name, size, actions);
      anchor.after(row);
      anchor = row;
    }
  }

  function renderStorage(data) {
    const list = $("storage-folders");
    list.replaceChildren();
    $("storage-grow-form").hidden = !data.volume;
    $("storage-bar").hidden = true;
    if (!data.volume) {
      $("storage-chip").textContent = "No volume";
      $("storage-usage").textContent = "There is no report volume yet. Deploy the app first.";
      return;
    }
    $("storage-grow-gb").value = String(Math.min(data.maxGb, data.volume.sizeGb + 1));
    $("storage-grow-gb").max = String(data.maxGb);
    $("storage-grow-gb").min = String(data.volume.sizeGb + 1);
    $("storage-chip").textContent = `${data.volume.sizeGb} GB volume (${data.volume.region})`;
    if (data.machine !== "reachable") {
      $("storage-usage").textContent = "The app's machine did not answer, so space and folders cannot be shown. It may still be starting; check again in a few seconds.";
      return;
    }
    const { usedBytes, totalBytes, freeBytes } = data.filesystem;
    const percent = Math.min(100, Math.round((usedBytes / totalBytes) * 100));
    $("storage-bar").hidden = false;
    $("storage-bar").className = percent >= 95 ? "bar full" : percent >= 80 ? "bar warn" : "bar";
    $("storage-bar").setAttribute("aria-valuenow", String(percent));
    $("storage-bar-fill").style.width = `${percent}%`;
    $("storage-usage").textContent = `${formatBytes(usedBytes)} used of ${formatBytes(totalBytes)} (${formatBytes(freeBytes)} free). New reports stop below 100 MB free.`;
    if (data.folders.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-row";
      empty.textContent = "No report folders yet.";
      list.append(empty);
      return;
    }
    for (const folder of data.folders) {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.className = "name";
      label.textContent = folder.name;
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = `${formatBytes(folder.bytes)}, ${ageText(folder.modified)}`;
      const actions = document.createElement("span");
      actions.className = "row-actions";
      actions.append(
        textButton("Files", "btn btn-sm", () => guarded(() => toggleFiles(item, folder.name))),
        textButton("Delete", "btn btn-sm btn-danger-ghost", () =>
          guarded(async () => {
            if (!(await askConfirm("Delete this report folder?", `${folder.name}\n\nIt is deleted from the Fly volume and cannot be recovered.`, "Delete"))) return;
            renderStorage(await working("Deleting folder…", () => api("DELETE", `/api/storage/folder?name=${encodeURIComponent(folder.name)}`)));
            toast("Folder deleted.");
          }),
        ),
      );
      item.append(label, detail, actions);
      list.append(item);
    }
  }

  function renderRetention(setting) {
    $("retention-age").value = String(setting.maxAgeDays);
    $("retention-keep").value = String(setting.keepLatest);
    $("retention-source").textContent = setting.maxAgeDays === 0 ? "Off" : `On: after ${setting.maxAgeDays} days`;
  }

  function renderLogs(lines) {
    const box = $("logs");
    box.replaceChildren();
    if (lines.length === 0) {
      const none = document.createElement("div");
      none.className = "none";
      none.textContent = "No recent log lines.";
      box.append(none);
      return;
    }
    for (const raw of lines) {
      const text = raw.replace(ANSI, "");
      const row = document.createElement("div");
      row.className = /\b(error|fatal|panic)\b/i.test(text) ? "ln err" : /\b(warn|warning)\b/i.test(text) ? "ln warn" : /\bMCP session opened\b/.test(text) ? "ln ok" : "ln";
      row.textContent = text;
      box.append(row);
    }
    box.scrollTop = box.scrollHeight;
  }

  async function refreshLogs() {
    renderLogs((await api("GET", "/api/logs")).lines);
  }

  async function copy(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied.`);
    } catch {
      toast(`Could not copy the ${label.toLowerCase()} automatically. Select it on the page and copy it by hand.`, true);
    }
  }

  $("add-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      const input = $("new-name");
      reveal(await working(serverAccounts ? "Creating token…" : "Creating token and applying to Fly…", () => api("POST", "/api/users", { name: input.value.trim() })));
      input.value = "";
      await refreshUsers();
      toast(serverAccounts ? "Token created. Copy it now; it is not shown again." : "Token created and applied.");
    });
  });
  $("tools-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      renderTools(await working("Saving tool lists and applying to Fly…", () => api("PUT", "/api/tools", { allow: toLines($("allow-list").value), deny: toLines($("deny-list").value) })));
      toast("Tool lists saved and applied. The app is restarting.");
    });
  });
  $("reset-tools").addEventListener("click", () =>
    guarded(async () => {
      if (!(await askConfirm("Reset tool access?", "Your saved lists are removed and the fly.toml defaults apply again. The app restarts.", "Reset"))) return;
      renderTools(await working("Saving tool lists and applying to Fly…", () => api("DELETE", "/api/tools")));
      toast("Reset to the fly.toml defaults.");
    }),
  );
  $("users-file-browse").addEventListener("click", () =>
    guarded(async () => {
      const chosen = await api("POST", "/api/users-file/browse", { mode: "folder" });
      if (chosen.cancelled) return;
      $("users-file-input").value = chosen.path;
      toast("Folder chosen. Check the path, then press Use this path.");
    }),
  );
  $("users-file-load").addEventListener("click", () =>
    guarded(async () => {
      const chosen = await api("POST", "/api/users-file/browse", { mode: "file" });
      if (chosen.cancelled) return;
      $("users-file-input").value = chosen.path;
      toast("File chosen. Check the path, then press Use this path.");
    }),
  );
  $("users-file-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      const path = $("users-file-input").value.trim();
      if (!(await askConfirm("Use this people file?", `${path}\n\nAn existing list there is used as it is. Otherwise the current list is copied there. The old file is not deleted.`, "Use this path"))) return;
      const result = await api("PUT", "/api/users-file", { path });
      renderUsersFile(result.usersFile, !$("users-file-browse").hidden, !$("users-file-load").hidden);
      renderUsers(result.users);
      toast(result.adopted ? "Using the existing list at that path." : "List copied to the new path and now in use.");
    });
  });
  $("storage-check").addEventListener("click", () =>
    guarded(async () => renderStorage(await working("Checking storage (this may wake the machine)…", () => api("GET", "/api/storage")))),
  );
  $("storage-grow-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      const gb = Number($("storage-grow-gb").value);
      if (!(await askConfirm("Make the volume bigger?", `The volume becomes ${gb} GB. Fly bills by size, and a volume cannot be made smaller again.`, "Grow volume"))) return;
      renderStorage(await working("Growing the volume…", () => api("POST", "/api/storage/grow", { sizeGb: gb })));
      toast("Volume grown.");
    });
  });
  $("retention-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      renderRetention(await working("Saving and applying to Fly…", () => api("PUT", "/api/retention", { maxAgeDays: Number($("retention-age").value), keepLatest: Number($("retention-keep").value) })));
      toast("Saved and applied. The app is restarting.");
    });
  });
  $("retention-reset").addEventListener("click", () =>
    guarded(async () => {
      if (!(await askConfirm("Turn off automatic deletion?", "Old reports are kept until you delete them. The app restarts.", "Turn off"))) return;
      renderRetention(await working("Saving and applying to Fly…", () => api("DELETE", "/api/retention")));
      toast("Automatic deletion is off.");
    }),
  );
  $("hide-toggle").addEventListener("click", () =>
    guarded(async () => {
      const turningOn = $("hide-toggle").textContent === "Turn on";
      if (!(await askConfirm(turningOn ? "Hide usernames?" : "Show usernames again?", turningOn ? "Claude will see codes instead of names. The app restarts." : "Claude will see real names again. The app restarts.", turningOn ? "Turn on" : "Turn off"))) return;
      renderHide(await working("Saving and applying to Fly…", () => api("PUT", "/api/hide-usernames", { enabled: turningOn })));
      toast(turningOn ? "Hiding usernames is on. The app is restarting." : "Hiding usernames is off. The app is restarting.");
    }),
  );
  $("hide-files-toggle").addEventListener("click", () =>
    guarded(async () => {
      const turningOn = !hideFilesOn;
      if (!(await askConfirm(turningOn ? "Code the report files?" : "Keep real names in report files?", turningOn ? "New reports are written with codes instead of names, and no PDF or Word copy is made. Reports already on the server do not change. The app restarts." : "New reports keep real names in their files again. The app restarts.", turningOn ? "Turn on" : "Turn off"))) return;
      renderHide(await working("Saving and applying to Fly…", () => api("PUT", "/api/hide-usernames/files", { enabled: turningOn })));
      toast(turningOn ? "Report files will be coded. The app is restarting." : "Report files keep real names. The app is restarting.");
    }),
  );
  $("hide-new-key").addEventListener("click", () =>
    guarded(async () => {
      if (!(await askConfirm("Make a new key?", "Every code changes, so codes in earlier notes or reports no longer match a person. The app restarts.", "Make a new key"))) return;
      renderHide(await working("Saving and applying to Fly…", () => api("POST", "/api/hide-usernames/key", {})));
      toast("New key made. Copy it now; it is not shown again.");
    }),
  );
  $("hide-key-copy").addEventListener("click", () => copy(hideKeyValue, "Key"));
  $("idle-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      renderIdle(await api("PUT", "/api/idle", { minutes: Number($("idle-minutes").value) }));
      toast("Idle timeout saved. The countdown restarted.");
    });
  });
  $("limits-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      renderLimits(await working("Saving limits and applying to Fly…", () => api("PUT", "/api/limits", { rate: Number($("limit-rate").value), authFail: Number($("limit-authfail").value) })));
      toast("Limits saved and applied. The app is restarting.");
    });
  });
  $("reset-limits").addEventListener("click", () =>
    guarded(async () => {
      if (!(await askConfirm("Reset limits?", "Your saved limits are removed and the defaults apply again. The app restarts.", "Reset"))) return;
      renderLimits(await working("Saving limits and applying to Fly…", () => api("DELETE", "/api/limits")));
      toast("Limits reset to the defaults.");
    }),
  );
  $("key-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      const input = $("new-key");
      const candidate = input.value.trim();
      input.value = ""; // clear immediately; the key is not kept in the page
      if (!(await askConfirm("Replace the SimpleMDM API key?", byUrl ? "The key is checked with SimpleMDM, then saved on the server (encrypted). It applies the next time the server restarts." : "The key is checked with SimpleMDM, then applied to Fly. The app restarts and live sessions end.", "Replace key"))) return;
      await withRecovery(recover => working(byUrl ? "Checking the key and saving it on the server…" : "Replacing API key and applying to Fly…", () => api("PUT", "/api/key", { key: candidate, ...(recover ? { recover: true } : {}) })));
      $("key-status").textContent = "Replaced just now";
      toast(byUrl ? "API key saved. Restart the server to use it." : "API key replaced. The app is restarting.");
    });
  });
  // The state is read from Fly (secret names), so every admin on every computer sees the same thing.
  $("allow-list").addEventListener("input", updateCounts);
  $("deny-list").addEventListener("input", updateCounts);
  $("copy-token").addEventListener("click", () => guarded(() => copy($("reveal").dataset.token ?? "", "Token")));
  $("copy-url").addEventListener("click", () => guarded(() => copy($("reveal").dataset.url ?? "", "URL")));
  $("copy-snippet").addEventListener("click", () => guarded(() => copy($("r-snippet").textContent ?? "", "All setup steps")));
  $("r-client").addEventListener("change", showSnippet);
  $("hide-reveal").addEventListener("click", hideReveal);
  $("refresh-logs").addEventListener("click", () => guarded(refreshLogs));

  (async () => {
    try {
      if (!code) throw new Error("No link code. Open the link printed in the terminal.");
      key = await signIn();
      const status = await api("GET", "/api/status");
      $("app-name").textContent = status.app;
      if (status.serverVersion) {
        $("server-version").textContent = `v${status.serverVersion}`;
        $("server-version").hidden = false;
      }
      renderIdle(await api("GET", "/api/idle"));
      if (status.fly === false) {
        // Connected by URL, not to a Fly app: only people can be managed here.
        for (const id of ["tools-h", "limits-h", "hide-h", "storage-h", "retention-h", "logs-h"]) $(id).closest("section").hidden = true;
        $("app-name").title = "Server";
      }
      serverAccounts = Boolean(status.serverAccounts);
      renderUsers(status.users);
      if (serverAccounts) {
        $("file-h").closest("section").hidden = true;
        $("backup-card").hidden = false;
        $("lede").textContent = "Manage who can reach your MCP server and which tools they can use. People are changed on the server right away; tool, limit and key changes restart the app, which ends live sessions.";
        $("reveal-hint").textContent = "Create a token to see how that person connects. A token is shown once, so copy it before leaving.";
      }
      else renderUsersFile(status.usersFile, status.canBrowse, status.canLoad);
      if (status.warning) {
        $("banner").textContent = status.warning;
        $("banner").hidden = false;
      }
      if (status.fly === false) {
        byUrl = true;
        $("key-hint").textContent = "Replace the key your server uses to reach SimpleMDM, for example after rotating it. The key is checked with SimpleMDM first, then saved on the server encrypted and write-only; it is never shown here. It applies the next time the server restarts. Use a read-only key.";
        $("server-card").hidden = false;
        $("refresh-server").addEventListener("click", () => refreshServer());
        await refreshServer();
      }
      if (status.fly === false) {
        // Connected by URL: the tool lists, limits, storage, key and logs all go through Fly, so none of it is loaded.
        $("lede").textContent = "Manage who can reach your MCP server. People are changed on the server right away; a token is shown once. Tool lists and limits are set in the server's own environment. The SimpleMDM key can be replaced below; it applies at the next restart.";
        document.querySelector(".foot").textContent = "Local console. It runs only on this computer and talks to the server at the address shown above.";
        setStatus("ok", "Connected");
        return;
      }
      renderTools(await api("GET", "/api/tools"));
      renderLimits(await api("GET", "/api/limits"));
      renderHide(await api("GET", "/api/hide-usernames"));
      renderRetention(await api("GET", "/api/retention"));
      setStatus("ok", "Connected");
      await refreshLogs();
    } catch (error) {
      setStatus("err", "Not connected");
      toast(error.message, true);
    }
  })();
})();
