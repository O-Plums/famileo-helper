function bindBusySubmit(root = document) {
  for (const form of root.querySelectorAll("[data-busy-submit]")) {
    form.addEventListener("submit", () => {
      for (const button of form.querySelectorAll("button[type='submit']")) {
        button.disabled = true;
      }
    });
  }
}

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

function montagePhotos() {
  const node = document.getElementById("montage-photos");
  if (!node) {
    return [];
  }
  try {
    return JSON.parse(node.textContent);
  } catch {
    return [];
  }
}

function fillMontagePicker(form) {
  const grid = form.querySelector("[data-montage-picker]");
  if (!grid || grid.dataset.ready === "1") {
    return;
  }
  const photoId = Number(form.closest("[data-photo-id]")?.dataset.photoId);
  const items = montagePhotos().filter((photo) => photo.id !== photoId);
  grid.replaceChildren();
  for (const photo of items) {
    const label = document.createElement("label");
    label.className = "montage-pick";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "extra_ids";
    input.value = String(photo.id);
    input.dataset.montageExtra = "";

    const image = document.createElement("img");
    image.dataset.src = `/photos/${photo.id}/thumb`;
    image.alt = photo.name;
    image.loading = "lazy";
    image.decoding = "async";
    image.width = 88;
    image.height = 88;

    const caption = document.createElement("span");
    caption.textContent = photo.name;

    label.append(input, image, caption);
    grid.append(label);
  }
  grid.dataset.ready = "1";
}

function hydrateMontageImages(root) {
  for (const image of root.querySelectorAll("img[data-src]")) {
    if (!image.getAttribute("src")) {
      image.src = image.dataset.src;
    }
  }
}

function bindMontageForms(root = document) {
  for (const form of root.querySelectorAll("[data-caption-form]")) {
    const panel = form.querySelector("[data-montage-panel]");
    if (!panel) {
      continue;
    }
    const publishBtn = form.querySelector("[data-publish]");
    const quotaBlocked = publishBtn?.hasAttribute("data-blocked");
    const templates = [...form.querySelectorAll("[data-montage-template]")];
    const countEl = form.querySelector("[data-montage-count]");
    const needEl = form.querySelector("[data-montage-need]");
    const preview = form.querySelector("[data-montage-preview]");
    const grid = form.querySelector("[data-montage-grid]");
    const slots = [...(grid?.querySelectorAll("[data-slot]") ?? [])];
    const primarySrc = form.closest(".story")?.querySelector(".story__photo img")?.src;

    const isMontage = () =>
      form.querySelector('input[name="layout"]:checked')?.value === "montage";

    function extras() {
      return [...form.querySelectorAll("[data-montage-extra]")];
    }

    function update() {
      const montage = isMontage();
      panel.hidden = !montage;
      if (montage) {
        fillMontagePicker(form);
        hydrateMontageImages(panel);
      }
      const extraBoxes = extras();
      const selected = extraBoxes.filter((box) => box.checked).length;
      const n = 1 + selected;
      const countForTemplates = Math.min(4, Math.max(2, n));
      let firstVisible = null;
      let checkedVisible = false;
      for (const input of templates) {
        const match = Number(input.dataset.count) === countForTemplates;
        input.disabled = !montage || !match;
        const label = input.closest("label");
        if (label) {
          label.hidden = !match;
        }
        if (match) {
          firstVisible ??= input;
          if (input.checked) {
            checkedVisible = true;
          }
        }
      }
      if (montage && firstVisible && !checkedVisible) {
        firstVisible.checked = true;
      }
      const maxed = selected >= 3;
      for (const box of extraBoxes) {
        box.disabled = !montage || (maxed && !box.checked);
      }
      if (countEl) {
        countEl.textContent = `${n} / 4`;
      }
      if (needEl) {
        needEl.hidden = !montage || n >= 2;
      }
      if (publishBtn && !quotaBlocked) {
        publishBtn.disabled = montage && n < 2;
      }

      const active = templates.find((input) => input.checked && !input.disabled);
      if (preview && grid && active) {
        const icon = active.dataset.icon || "p5050";
        const orientation = active.dataset.orientation || "portrait";
        const count = Number(active.dataset.count) || 2;
        preview.dataset.orientation = orientation;
        grid.className = `montage-preview__grid montage-icon--${icon}`;
        const sources = [
          primarySrc,
          ...extraBoxes
            .filter((box) => box.checked)
            .map((box) => {
              const image = box.closest("label")?.querySelector("img");
              return image?.currentSrc || image?.src || image?.dataset.src;
            }),
        ];
        for (const [index, image] of slots.entries()) {
          if (index >= count) {
            image.hidden = true;
            image.removeAttribute("src");
            image.classList.remove("is-empty");
            continue;
          }
          const src = sources[index];
          image.hidden = false;
          image.classList.toggle("is-empty", !src);
          if (src) {
            image.src = src;
          } else {
            image.removeAttribute("src");
          }
        }
      }
    }

    form.addEventListener("change", update);
    update();
  }
}

function bindDatePickers(root = document) {
  for (const input of root.querySelectorAll("[data-photo-date]")) {
    input.addEventListener("change", async () => {
      const url = input.getAttribute("data-date-url");
      if (!url || !input.value) {
        return;
      }
      input.classList.remove("photo-date--ok", "photo-date--err");
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          credentials: "same-origin",
          body: new URLSearchParams({ taken_at: input.value }),
        });
        input.classList.add(response.ok ? "photo-date--ok" : "photo-date--err");
      } catch {
        input.classList.add("photo-date--err");
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindCaptionCounters();
  bindBusySubmit();
  bindDatePickers();
  bindSessionUpload();
  bindMontageForms();
});
