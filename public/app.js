function bindCaptionCounters(root = document) {
  for (const form of root.querySelectorAll("[data-caption-form]")) {
    const input = form.querySelector("[data-caption-input]");
    const counter = form.querySelector("[data-caption-count]");
    if (!input || !counter) {
      continue;
    }
    const update = () => {
      counter.textContent = `${input.value.length} / ${input.maxLength || 1000}`;
    };
    input.addEventListener("input", update);
    update();

    form.addEventListener("submit", () => {
      for (const button of form.querySelectorAll("button[type='submit']")) {
        button.disabled = true;
      }
    });
  }
}

function bindSessionUpload(root = document) {
  for (const box of root.querySelectorAll("[data-session-upload]")) {
    const input = box.querySelector("[data-session-file]");
    const status = box.querySelector("[data-session-status]");
    if (!input) {
      continue;
    }
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) {
        return;
      }
      if (status) {
        status.hidden = false;
        status.textContent = "…";
        status.classList.remove("session-upload__status--ok", "session-upload__status--err");
      }
      try {
        const text = await file.text();
        const body = JSON.parse(text);
        const response = await fetch("/famileo/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(body),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || `HTTP ${response.status}`);
        }
        if (status) {
          status.textContent = payload.message || "OK";
          status.classList.add("session-upload__status--ok");
        }
        location.reload();
      } catch (error) {
        if (status) {
          status.textContent = error.message || String(error);
          status.classList.add("session-upload__status--err");
        }
      } finally {
        input.value = "";
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindCaptionCounters();
  bindSessionUpload();
});
