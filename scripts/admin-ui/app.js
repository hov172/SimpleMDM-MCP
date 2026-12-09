// Admin page logic. Values are only ever set as text, never parsed as markup.
(() => {
  "use strict";

  const params = new URLSearchParams(location.hash.slice(1));
  const key = params.get("k") ?? "";
  history.replaceState(null, "", location.pathname); // drop the key from the address bar and history

  const $ = id => document.getElementById(id);
  const banner = $("banner");

  const showBanner = (message, isError = true) => {
    banner.textContent = message;
    banner.hidden = !message;
    banner.classList.toggle("error", isError);
  };

  async function api(method, path, body) {
    const response = await fetch(path, {
      method,
      headers: { "x-admin-key": key, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
    return data;
  }

  function reveal(details) {
    $("r-url").textContent = details.url;
    $("r-token").textContent = details.token;
    $("r-command").textContent = details.command;
    $("reveal").hidden = false;
    $("reveal").dataset.token = details.token;
    $("reveal").dataset.command = details.command;
    $("reveal").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function hideReveal() {
    $("reveal").hidden = true;
    for (const id of ["r-url", "r-token", "r-command"]) $(id).textContent = "";
    delete $("reveal").dataset.token;
    delete $("reveal").dataset.command;
  }

  async function guarded(task) {
    try {
      showBanner("");
      await task();
    } catch (error) {
      showBanner(error.message);
    }
  }

  function renderUsers(names) {
    const list = $("users");
    list.replaceChildren();
    if (names.length === 0) {
      const empty = document.createElement("li");
      empty.className = "muted";
      empty.textContent = "No personal tokens yet.";
      list.append(empty);
      return;
    }
    for (const name of names) {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = name;
      const show = document.createElement("button");
      show.type = "button";
      show.textContent = "Show";
      show.addEventListener("click", () => guarded(async () => reveal(await api("GET", `/api/users/${encodeURIComponent(name)}`))));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger";
      remove.textContent = "Revoke";
      remove.addEventListener("click", () =>
        guarded(async () => {
          if (!confirm(`Revoke ${name}? Their client stops working and the app restarts.`)) return;
          await api("DELETE", `/api/users/${encodeURIComponent(name)}`);
          hideReveal();
          await refreshUsers();
          showBanner(`${name} revoked.`, false);
        }),
      );
      item.append(label, show, remove);
      list.append(item);
    }
  }

  async function refreshUsers() {
    renderUsers((await api("GET", "/api/users")).users);
  }

  const toLines = text => text.split("\n").map(line => line.trim()).filter(Boolean);

  function renderTools(tools) {
    $("allow-list").value = tools.allow.join("\n");
    $("deny-list").value = tools.deny.join("\n");
    $("tools-source").textContent =
      tools.source === "saved"
        ? "Using the lists saved here (they override fly.toml)."
        : "Using the defaults from fly.toml. Saving creates your own lists.";
  }

  async function refreshLogs() {
    $("logs").textContent = (await api("GET", "/api/logs")).lines.join("\n");
  }

  async function copy(text, label) {
    await navigator.clipboard.writeText(text);
    showBanner(`${label} copied.`, false);
  }

  $("add-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      const input = $("new-name");
      reveal(await api("POST", "/api/users", { name: input.value.trim() }));
      input.value = "";
      await refreshUsers();
    });
  });
  $("tools-form").addEventListener("submit", event => {
    event.preventDefault();
    guarded(async () => {
      renderTools(await api("PUT", "/api/tools", { allow: toLines($("allow-list").value), deny: toLines($("deny-list").value) }));
      showBanner("Tool lists saved and applied. The app is restarting.", false);
    });
  });
  $("reset-tools").addEventListener("click", () =>
    guarded(async () => {
      if (!confirm("Remove your saved lists and go back to the fly.toml defaults? The app restarts.")) return;
      renderTools(await api("DELETE", "/api/tools"));
      showBanner("Reset to the fly.toml defaults.", false);
    }),
  );
  $("copy-token").addEventListener("click", () => guarded(() => copy($("reveal").dataset.token ?? "", "Token")));
  $("copy-command").addEventListener("click", () => guarded(() => copy($("reveal").dataset.command ?? "", "Command")));
  $("hide-reveal").addEventListener("click", hideReveal);
  $("refresh-logs").addEventListener("click", () => guarded(refreshLogs));

  guarded(async () => {
    if (!key) throw new Error("No admin key. Open the full URL printed in the terminal.");
    const status = await api("GET", "/api/status");
    $("app-name").textContent = `Fly app: ${status.app}`;
    renderUsers(status.users);
    renderTools(await api("GET", "/api/tools"));
    await refreshLogs();
  });
})();
