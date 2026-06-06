import { createServer } from "node:http";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const guideLibraryDir = join(__dirname, "guide-library");
const port = Number(process.env.PORT || 5177);
const lmStudioBaseUrl = process.env.LMSTUDIO_URL || "http://127.0.0.1:1234";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml"
};

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body));
}

function readRequestJson(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 30_000_000) {
        req.destroy(new Error("Request body is too large."));
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function sanitizeGuideName(name) {
  const rawParts = String(name || "guide.md")
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const parts = rawParts.length ? rawParts : ["guide.md"];
  const safeParts = parts.map((part) => {
    return part
      .replace(/[^a-zA-Z0-9._ -]/g, "_")
      .replace(/^\.+$/, "_")
      .slice(0, 120);
  });
  const lastIndex = safeParts.length - 1;
  if (!/\.(md|markdown)$/i.test(safeParts[lastIndex])) {
    safeParts[lastIndex] += ".md";
  }

  return safeParts.join("/");
}

function resolveGuidePath(name) {
  const safeName = sanitizeGuideName(name);
  const filePath = join(guideLibraryDir, safeName);
  if (!filePath.startsWith(guideLibraryDir)) {
    throw new Error("Invalid guide path.");
  }

  return { safeName, filePath };
}

async function listSavedGuides(dir = guideLibraryDir, prefix = "") {
  await mkdir(guideLibraryDir, { recursive: true });
  const entries = await readdir(dir, { withFileTypes: true });
  const guides = [];

  for (const entry of entries) {
    const relativeName = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      guides.push(...(await listSavedGuides(fullPath, relativeName)));
    } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
      const content = await readFile(fullPath, "utf-8");
      guides.push({
        id: `saved:${relativeName}`,
        name: relativeName,
        content,
        saved: true,
        active: true
      });
    }
  }

  return guides.sort((a, b) => a.name.localeCompare(b.name));
}

async function handleGetGuides(res) {
  try {
    sendJson(res, 200, { guides: await listSavedGuides() });
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "Could not load saved guides."
    });
  }
}

async function handleSaveGuides(req, res) {
  try {
    const body = await readRequestJson(req);
    const guides = Array.isArray(body.guides) ? body.guides : [];
    const saved = [];

    await mkdir(guideLibraryDir, { recursive: true });
    for (const guide of guides) {
      const { safeName, filePath } = resolveGuidePath(guide.name);
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, String(guide.content || ""), "utf-8");
      saved.push({
        id: `saved:${safeName}`,
        name: safeName,
        content: String(guide.content || ""),
        saved: true,
        active: true
      });
    }

    sendJson(res, 200, { guides: saved });
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "Could not save guides."
    });
  }
}

async function handleDeleteGuide(req, res) {
  try {
    const body = await readRequestJson(req);
    const { safeName, filePath } = resolveGuidePath(body.name);
    await unlink(filePath);
    sendJson(res, 200, { deleted: safeName });
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "Could not delete saved guide."
    });
  }
}

async function getLoadedModel() {
  const localApiResponse = await fetch(`${lmStudioBaseUrl}/api/v0/models`).catch(() => null);
  if (localApiResponse?.ok) {
    const localPayload = await localApiResponse.json();
    const loadedModel = localPayload?.data?.find((model) => {
      return model?.state === "loaded" && model?.type !== "embeddings";
    });

    if (loadedModel?.id) {
      return loadedModel.id;
    }

    throw new Error("LM Studio did not report a loaded chat or vision model.");
  }

  const response = await fetch(`${lmStudioBaseUrl}/v1/models`);
  if (!response.ok) {
    throw new Error(`LM Studio model lookup failed with ${response.status}.`);
  }

  const payload = await response.json();
  const model = payload?.data?.[0]?.id;
  if (!model) {
    throw new Error("LM Studio did not report a loaded model.");
  }

  return model;
}

function buildInstruction({ guideText, prompt, negativeEnabled, count, wordLimit, hasImages, imageMode }) {
  const parts = [
    "You are an expert prompt engineer for text-to-image and image-to-image generation.",
    "Use the selected markdown style guides as rules and inspiration, but output only usable final prompt text.",
    "Do not explain your process. Do not include markdown fences.",
    `Create ${count} prompt${count === 1 ? "" : "s"}.`
  ];

  if (wordLimit) {
    parts.push(`Keep each positive prompt to about ${wordLimit} words or fewer.`);
  }

  if (negativeEnabled) {
    parts.push("For each prompt, include a separate Negative Prompt line.");
  } else {
    parts.push("Do not include a negative prompt.");
  }

  if (hasImages) {
    if (imageMode === "i2i") {
      parts.push("The user supplied reference images for image-to-image editing. Write a prompt that describes the desired transformation of the existing image.");
    } else {
      parts.push("The user supplied reference images as visual source material for a text-to-image prompt.");
      parts.push("Analyze what is visible and write a fresh T2I generation prompt that could recreate the scene from scratch.");
      parts.push("Do not write editing instructions. Do not say to preserve the same person, same identity, same pose, same face, or same microphone position.");
      parts.push("If the image contains subtitles, handles, channel UI, watermarks, empty overlay boxes, or social media interface elements, ignore those artifacts unless the user explicitly asks to include them.");
      parts.push("Describe the clean subject, setting, composition, lighting, style, camera/framing, colors, mood, and important visual details.");
    }
  }

  parts.push("");
  parts.push("Selected markdown style guides:");
  parts.push(guideText || "No guide files selected.");
  parts.push("");
  parts.push("User prompt:");
  parts.push(prompt);

  return parts.join("\n");
}

function buildUserContent({ text, images }) {
  if (!images?.length) {
    return text;
  }

  return [
    { type: "text", text },
    ...images.map((image) => ({
      type: "image_url",
      image_url: {
        url: image.dataUrl
      }
    }))
  ];
}

function extractGeneratedText(payload) {
  if (Array.isArray(payload?.output)) {
    const messageText = payload.output
      .filter((part) => part?.type === "message" || part?.type === "text")
      .map((part) => String(part.content || "").trim())
      .filter(Boolean)
      .join("\n\n");

    if (messageText) {
      return messageText;
    }
  }

  const message = payload?.choices?.[0]?.message;
  const content = message?.content?.trim();
  if (content) {
    return content;
  }

  return "";
}

async function requestLmStudioText({ model, instruction }) {
  return fetch(`${lmStudioBaseUrl}/api/v1/chat`, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model,
      system_prompt: "You write concise, vivid image-generation prompts for creative tools. Output only the final prompt text.",
      input: instruction,
      temperature: 0.7
    })
  });
}

async function requestLmStudioOpenAi({ model, instruction, images }) {
  return fetch(`${lmStudioBaseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      messages: [
        {
          role: "system",
          content: "You write concise, vivid image-generation prompts for creative tools. Output only the final prompt text."
        },
        {
          role: "user",
          content: buildUserContent({ text: instruction, images })
        }
      ]
    })
  });
}

async function handleGenerate(req, res) {
  try {
    const body = await readRequestJson(req);
    const prompt = String(body.prompt || "").trim();
    const activeGuides = Array.isArray(body.guides) ? body.guides : [];
    const images = Array.isArray(body.images) ? body.images : [];
    const imageMode = body.imageMode === "i2i" ? "i2i" : "t2i";
    const count = Math.max(1, Math.min(20, Number.parseInt(body.count, 10) || 1));
    const rawWordLimit = String(body.wordLimit || "").trim();
    const wordLimit = rawWordLimit ? Math.max(1, Number.parseInt(rawWordLimit, 10) || 0) : "";

    if (!prompt && activeGuides.length === 0 && images.length === 0) {
      sendJson(res, 400, { error: "Add a text prompt, guide, or image before generating." });
      return;
    }

    const guideText = activeGuides
      .map((guide) => `# ${guide.name || "Untitled guide"}\n${guide.content || ""}`)
      .join("\n\n---\n\n");

    const model = await getLoadedModel();
    const instruction = buildInstruction({
      guideText,
      prompt: prompt || "Create a polished generation prompt from the supplied guides and images.",
      negativeEnabled: Boolean(body.negativeEnabled),
      count,
      wordLimit,
      hasImages: images.length > 0,
      imageMode
    });

    const lmResponse = images.length
      ? await requestLmStudioOpenAi({ model, instruction, images })
      : await requestLmStudioText({ model, instruction });

    const payload = await lmResponse.json().catch(() => ({}));
    if (!lmResponse.ok) {
      sendJson(res, lmResponse.status, {
        error: payload?.error?.message || `LM Studio request failed with ${lmResponse.status}.`
      });
      return;
    }

    sendJson(res, 200, {
      model,
      output: extractGeneratedText(payload) || "LM Studio completed but returned no final text."
    });
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "Unknown generation error."
    });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const rawPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const normalizedPath = normalize(rawPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(publicDir, normalizedPath);

  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const content = await readFile(filePath);
    res.writeHead(200, {
      "content-type": mimeTypes[extname(filePath).toLowerCase()] || "application/octet-stream"
    });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

const server = createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/generate") {
    void handleGenerate(req, res);
    return;
  }

  if (req.method === "GET" && req.url === "/api/guides") {
    void handleGetGuides(res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/guides") {
    void handleSaveGuides(req, res);
    return;
  }

  if (req.method === "DELETE" && req.url === "/api/guides") {
    void handleDeleteGuide(req, res);
    return;
  }

  if (req.method === "GET") {
    void serveStatic(req, res);
    return;
  }

  res.writeHead(405);
  res.end("Method not allowed");
});

server.listen(port, () => {
  console.log(`Prompt Guide Studio is running at http://localhost:${port}`);
  console.log(`LM Studio endpoint: ${lmStudioBaseUrl}/v1`);
});
