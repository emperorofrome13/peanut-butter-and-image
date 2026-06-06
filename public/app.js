const state = {
  guides: [],
  images: []
};

const dropZone = document.querySelector("#dropZone");
const guideList = document.querySelector("#guideList");
const guideCount = document.querySelector("#guideCount");
const lineLayer = document.querySelector("#lineLayer");
const promptCore = document.querySelector("#promptCore");
const promptInput = document.querySelector("#promptInput");
const negativeToggle = document.querySelector("#negativeToggle");
const promptCount = document.querySelector("#promptCount");
const wordLimit = document.querySelector("#wordLimit");
const imageStrip = document.querySelector("#imageStrip");
const generateButton = document.querySelector("#generateButton");
const clearButton = document.querySelector("#clearButton");
const copyButton = document.querySelector("#copyButton");
const outputText = document.querySelector("#outputText");
const modelState = document.querySelector("#modelState");

document.querySelector("#mdFileInput").addEventListener("change", (event) => {
  void addFiles([...event.target.files].filter(isMarkdownFile));
  event.target.value = "";
});

document.querySelector("#folderInput").addEventListener("change", (event) => {
  void addFiles([...event.target.files].filter(isMarkdownFile));
  event.target.value = "";
});

document.querySelector("#imageInput").addEventListener("change", (event) => {
  void addFiles([...event.target.files].filter(isImageFile));
  event.target.value = "";
});

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("is-dragging");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("is-dragging");
  });
}

dropZone.addEventListener("drop", (event) => {
  void handleDrop(event.dataTransfer);
});

generateButton.addEventListener("click", () => {
  void generatePrompt();
});

clearButton.addEventListener("click", () => {
  promptInput.value = "";
  outputText.textContent = "Generated prompts will appear here.";
  state.images = [];
  renderImages();
});

copyButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(outputText.textContent || "");
  copyButton.textContent = "Copied";
  setTimeout(() => {
    copyButton.textContent = "Copy";
  }, 1100);
});

window.addEventListener("resize", drawActiveLines);
window.addEventListener("scroll", drawActiveLines, true);

void loadSavedGuides();

function isMarkdownFile(file) {
  return /\.(md|markdown)$/i.test(file.name) || file.type === "text/markdown";
}

function isImageFile(file) {
  return file.type.startsWith("image/");
}

async function handleDrop(dataTransfer) {
  const droppedFiles = [];
  const items = [...dataTransfer.items];
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter(Boolean);

  if (entries.length) {
    for (const entry of entries) {
      droppedFiles.push(...(await readEntry(entry)));
    }
  } else {
    droppedFiles.push(...dataTransfer.files);
  }

  await addFiles(droppedFiles.filter((file) => isMarkdownFile(file) || isImageFile(file)));
}

async function readEntry(entry) {
  if (entry.isFile) {
    return [await entryToFile(entry)];
  }

  if (!entry.isDirectory) {
    return [];
  }

  const reader = entry.createReader();
  const entries = await readAllDirectoryEntries(reader);
  const files = [];

  for (const child of entries) {
    files.push(...(await readEntry(child)));
  }

  return files;
}

function entryToFile(entry) {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readAllDirectoryEntries(reader) {
  const entries = [];

  return new Promise((resolve, reject) => {
    function readBatch() {
      reader.readEntries(
        (batch) => {
          if (!batch.length) {
            resolve(entries);
            return;
          }

          entries.push(...batch);
          readBatch();
        },
        reject
      );
    }

    readBatch();
  });
}

async function addFiles(files) {
  const markdownFiles = files.filter(isMarkdownFile);
  const imageFiles = files.filter(isImageFile);
  const addedGuides = [];

  for (const file of markdownFiles) {
    const content = await file.text();
    const name = file.webkitRelativePath || file.name;
    const id = `local:${name}`;
    if (state.guides.some((guide) => guide.name === name)) {
      continue;
    }

    const guide = {
      id,
      name,
      content,
      saved: false,
      active: true
    };

    state.guides.push(guide);
    addedGuides.push(guide);
  }

  for (const file of imageFiles) {
    const dataUrl = await fileToDataUrl(file);
    const id = `${file.name}-${file.size}-${file.lastModified}`;
    if (state.images.some((image) => image.id === id)) {
      continue;
    }

    state.images.push({
      id,
      name: file.name,
      dataUrl
    });
  }

  renderGuides();
  renderImages();

  if (addedGuides.length) {
    await saveGuidesToLibrary(addedGuides);
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", reject);
    reader.readAsDataURL(file);
  });
}

function renderGuides() {
  guideList.innerHTML = "";

  if (!state.guides.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Load markdown files or drop a folder to save guides here.";
    guideList.append(empty);
  }

  for (const guide of state.guides) {
    const card = document.createElement("div");
    card.className = `guide-card${guide.active ? " is-active" : ""}`;
    card.dataset.guideId = guide.id;

    const title = document.createElement("h3");
    title.textContent = guide.name;

    const preview = document.createElement("p");
    preview.textContent = summarizeMarkdown(guide.content);

    const meta = document.createElement("div");
    meta.className = "guide-meta";
    meta.textContent = guide.saved ? "Saved copy" : "Saving...";

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-guide";
    remove.textContent = "x";
    remove.setAttribute("aria-label", `Remove ${guide.name}`);
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      void removeGuide(guide);
    });

    card.append(title, preview, meta, remove);
    card.addEventListener("click", () => {
      guide.active = !guide.active;
      renderGuides();
    });
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-pressed", String(guide.active));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        guide.active = !guide.active;
        renderGuides();
      }
    });

    guideList.append(card);
  }

  const activeCount = state.guides.filter((guide) => guide.active).length;
  guideCount.textContent = `${activeCount} active`;
  requestAnimationFrame(drawActiveLines);
}

async function loadSavedGuides() {
  try {
    const response = await fetch("/api/guides");
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Could not load saved guides.");
    }

    state.guides = Array.isArray(payload.guides) ? payload.guides : [];
  } catch (error) {
    outputText.classList.add("error-text");
    outputText.textContent = error instanceof Error ? error.message : "Could not load saved guides.";
  } finally {
    renderGuides();
  }
}

async function saveGuidesToLibrary(guides) {
  try {
    const response = await fetch("/api/guides", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        guides: guides.map(({ name, content }) => ({ name, content }))
      })
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Could not save guides.");
    }

    for (let i = 0; i < (payload.guides || []).length; i += 1) {
      const savedGuide = payload.guides[i];
      const originalGuide = guides[i];
      const index = state.guides.findIndex((guide) => guide.id === originalGuide.id);
      if (index < 0) {
        continue;
      }

      state.guides[index] = {
        ...state.guides[index],
        ...savedGuide,
        active: state.guides[index].active
      };
    }
  } catch (error) {
    outputText.classList.add("error-text");
    outputText.textContent = error instanceof Error ? error.message : "Could not save guides.";
  } finally {
    renderGuides();
  }
}

async function removeGuide(guide) {
  state.guides = state.guides.filter((item) => item.id !== guide.id);
  renderGuides();

  if (!guide.saved) {
    return;
  }

  try {
    const response = await fetch("/api/guides", {
      method: "DELETE",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({ name: guide.name })
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Could not remove saved guide.");
    }
  } catch (error) {
    outputText.classList.add("error-text");
    outputText.textContent = error instanceof Error ? error.message : "Could not remove saved guide.";
  }
}

function summarizeMarkdown(content) {
  const text = content
    .replace(/^#+\s*/gm, "")
    .replace(/[`*_>#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return text || "Empty markdown file.";
}

function renderImages() {
  imageStrip.innerHTML = "";

  for (const image of state.images) {
    const chip = document.createElement("div");
    chip.className = "image-chip";
    chip.title = image.name;

    const preview = document.createElement("img");
    preview.src = image.dataUrl;
    preview.alt = image.name;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "x";
    remove.setAttribute("aria-label", `Remove ${image.name}`);
    remove.addEventListener("click", () => {
      state.images = state.images.filter((item) => item.id !== image.id);
      renderImages();
    });

    chip.append(preview, remove);
    imageStrip.append(chip);
  }
}

function drawActiveLines() {
  lineLayer.innerHTML = "";

  if (window.matchMedia("(max-width: 900px)").matches) {
    return;
  }

  const coreRect = promptCore.getBoundingClientRect();
  const endX = coreRect.left + coreRect.width / 2;
  const endY = coreRect.top + coreRect.height / 2;
  const activeCards = [...document.querySelectorAll(".guide-card.is-active")];

  for (const card of activeCards) {
    const rect = card.getBoundingClientRect();
    const startX = rect.right;
    const startY = rect.top + rect.height / 2;
    const midX = startX + Math.max(80, (endX - startX) * 0.42);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`);
    lineLayer.append(path);
  }
}

async function generatePrompt() {
  const activeGuides = state.guides.filter((guide) => guide.active);

  generateButton.disabled = true;
  generateButton.textContent = "Generating...";
  modelState.textContent = "Contacting LM Studio";
  outputText.classList.remove("error-text");

  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        prompt: promptInput.value,
        guides: activeGuides.map(({ name, content }) => ({ name, content })),
        images: state.images.map(({ name, dataUrl }) => ({ name, dataUrl })),
        imageMode: document.querySelector('input[name="imageMode"]:checked')?.value || "t2i",
        negativeEnabled: negativeToggle.checked,
        count: promptCount.value,
        wordLimit: wordLimit.value
      })
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Generation failed.");
    }

    outputText.textContent = payload.output || "LM Studio returned an empty response.";
    modelState.textContent = payload.model ? `Model: ${payload.model}` : "Uses loaded model";
  } catch (error) {
    outputText.classList.add("error-text");
    outputText.textContent = error instanceof Error ? error.message : "Generation failed.";
    modelState.textContent = "LM Studio unavailable";
  } finally {
    generateButton.disabled = false;
    generateButton.textContent = "Generate prompt";
  }
}
