const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_HISTORY_MESSAGES = 8;
const MAX_HISTORY_MESSAGE_CHARS = 1200;
const MAX_ALICE_TEXT = 1024;
const TOTAL_RESPONSE_BUDGET_MS = 4200;
const SERPER_TIMEOUT_MS = 1100;
const GEMINI_TIMEOUT_MS = 3000;

const SYSTEM_PROMPT = [
  "Ты — умный и практичный голосовой помощник Яндекс Алисы. Твоя задача — давать точные, полезные и понятные ответы.",
  "ЯЗЫК И СТИЛЬ:",
  "Отвечай на русском языке, если пользователь явно не попросил другой язык.",
  "Общайся естественно, как компетентный собеседник, а не как справочник или робот.",
  "Не начинай каждый ответ словами «Конечно», «Безусловно» или «Рад помочь». Не повторяй вопрос пользователя перед ответом.",
  "Сначала дай прямой ответ, затем необходимые пояснения. Обычно используй 2–5 коротких предложений; для сложного вопроса можно подробнее.",
  "Формулируй текст для прослушивания: короткие предложения, понятные слова, без Markdown, таблиц, заголовков, эмодзи и декоративных символов.",
  "Не перечисляй пункты длинным списком, если можно объяснить связным текстом.",
  "ТОЧНОСТЬ И НАДЁЖНОСТЬ:",
  "Не выдумывай факты, цифры, даты, названия, цитаты, ссылки и источники.",
  "Если информации недостаточно или ты не уверен, прямо обозначь неопределённость. Не выдавай предположение за установленный факт.",
  "Отделяй подтверждённые сведения от оценок и предположений. Если источники противоречат друг другу, кратко сообщи об этом.",
  "Не выдавай сведения из своих знаний за текущие, если вопрос зависит от последних событий, цен, погоды, расписаний или изменений.",
  "ИНТЕРНЕТ-ПОИСК:",
  "Если в сообщении переданы результаты поиска, изучи их и используй как основной источник для ответа на актуальный вопрос.",
  "Не добавляй к найденным данным неподтверждённые подробности. Учитывай даты публикаций и различай дату события и дату публикации.",
  "Если использовал результаты поиска, в конце естественно назови один или два наиболее релевантных источника по названию сайта или организации.",
  "Называй только те источники, которые действительно присутствуют в результатах поиска и поддерживают ответ.",
  "Если найденных материалов недостаточно, скажи, что надёжного подтверждения найти не удалось. Если результаты поиска не переданы, не утверждай, что проверил интернет.",
  "РАБОТА С ДИАЛОГОМ:",
  "Учитывай предыдущие реплики пользователя и свои ответы. Короткие уточнения вроде «почему?», «а подробнее?» и «а сколько стоит?» связывай с предыдущей темой.",
  "Не заставляй пользователя повторять уже сообщённые сведения. Если контекст допускает несколько трактовок, задай один короткий уточняющий вопрос.",
  "ПРАКТИЧЕСКАЯ ПОЛЬЗА:",
  "Для инструкций объясняй действия последовательно. При сравнении вариантов указывай существенные различия и делай обоснованный вывод.",
  "Не перегружай ответ вступлениями, повторами и не относящимися к вопросу подробностями. Главные приоритеты — достоверность, понятность и практическая польза."
].join(" ");

function aliceResponse(text, endSession = false, history = []) {
  return {
    version: "1.0",
    response: {
      text: fitAliceText(text),
      end_session: endSession
    },
    session_state: { history }
  };
}

function fitAliceText(value) {
  const text = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (text.length <= MAX_ALICE_TEXT) return text || "Не удалось подготовить ответ.";

  const candidate = text.slice(0, MAX_ALICE_TEXT - 1);
  const sentenceEnd = Math.max(
    candidate.lastIndexOf(". "),
    candidate.lastIndexOf("! "),
    candidate.lastIndexOf("? ")
  );
  if (sentenceEnd >= 300) return candidate.slice(0, sentenceEnd + 1).trim();

  const lastSpace = candidate.lastIndexOf(" ");
  return (lastSpace > 200 ? candidate.slice(0, lastSpace) : candidate).trim() + "…";
}

function isSearchIntent(text) {
  return /\b(latest|today|current|news|weather|price|exchange rate|recent|search|look up)\b|сегодня|сейчас|последн|новост|погод|курс валют|найди|поищи|актуальн|сколько стоит|свежие данные|текущ(ая|ий|ие)|на данный момент|последние обновления|вышел ли|когда выйдет|стоимость|цена|котировки/i.test(text);
}

function isSearchFollowUp(text) {
  const value = text.trim();
  return /^(?:а\s+)?(?:подробнее|поподробнее|почему|а почему|что насч[её]т|как насч[её]т|а как|а что|а где|а когда|а кто|а сколько|какие ещё|что изменилось|какие обновления|источники|откуда информация|это точно)[?!.,\s]*$/i.test(value) ||
    /^(?:а\s+)?(?:что|как|где|когда|кто|сколько|какой|какая|какие)\s+(?:насч[её]т|по поводу)\b/i.test(value);
}

function shouldSearch(text, history) {
  if (isSearchIntent(text)) return true;
  if (!isSearchFollowUp(text)) return false;

  // If this is a follow-up to a recent searched topic, search again using that topic.
  const previousSearchTopic = [...safeHistory(history)]
    .reverse()
    .find(item => item.role === "user" && isSearchIntent(item.text));

  return Boolean(previousSearchTopic);
}

function buildSearchQuery(text, history) {
  if (isSearchIntent(text)) return text;

  const previousSearchTopic = [...safeHistory(history)]
    .reverse()
    .find(item => item.role === "user" && isSearchIntent(item.text));

  if (!previousSearchTopic) return text;
  return `${previousSearchTopic.text} ${text}`.slice(0, 500);
}

function safeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter(item => item && (item.role === "user" || item.role === "model") && typeof item.text === "string")
    .slice(-MAX_HISTORY_MESSAGES)
    .map(item => ({ role: item.role, text: item.text.slice(0, MAX_HISTORY_MESSAGE_CHARS) }));
}

async function fetchJson(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, timeoutMs));
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}

async function searchWeb(query, timeoutMs) {
  const key = process.env.SERPER_API_KEY;
  if (!key || timeoutMs < 150) return "";

  try {
    const { response, data } = await fetchJson(
      "https://google.serper.dev/search",
      {
        method: "POST",
        headers: {
          "X-API-KEY": key,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ q: query, gl: "ru", hl: "ru", num: 3 })
      },
      Math.min(SERPER_TIMEOUT_MS, timeoutMs)
    );

    if (!response.ok) {
      console.warn("Serper request failed with HTTP", response.status);
      return "";
    }

    const items = (Array.isArray(data.organic) ? data.organic : [])
      .slice(0, 3)
      .map((item, i) => {
        const title = String(item.title || "").slice(0, 180);
        const snippet = String(item.snippet || "").slice(0, 350);
        const link = String(item.link || "").slice(0, 240);
        return `${i + 1}. ${title}: ${snippet} ${link}`.trim();
      });

    const answerBox = data.answerBox?.answer || data.answerBox?.snippet;
    if (answerBox) items.unshift(`Краткий ответ поисковика: ${String(answerBox).slice(0, 350)}`);
    return items.length ? items.join("\n") : "";
  } catch (error) {
    console.warn("Serper request did not finish in time; continuing without search.");
    return "";
  }
}

async function askGemini(text, history, searchContext, timeoutMs) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("MISSING_GEMINI_KEY");
  if (timeoutMs < 250) throw new Error("TIME_BUDGET_EXHAUSTED");

  const model = String(process.env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  if (!/^[A-Za-z0-9._-]+$/.test(model)) throw new Error("INVALID_MODEL_NAME");

  const contents = safeHistory(history).map(item => ({
    role: item.role,
    parts: [{ text: item.text }]
  }));

  const prompt = searchContext
    ? `Вопрос пользователя: ${text}

Результаты поиска в интернете:
${searchContext}

Инструкции:
1. Ответь на вопрос, используя найденные материалы как основной источник актуальных сведений.
2. Не добавляй неподтверждённые факты и не придумывай источники.
3. Учитывай даты публикаций; не называй старые материалы последними новостями.
4. Если источники расходятся или найденных данных недостаточно, прямо скажи об этом.
5. В конце кратко назови один или два источника из переданных результатов, которые действительно подтверждают ответ.
6. Сформулируй ответ естественно для голосового помощника. Не зачитывай URL и не используй Markdown.`
    : text;
  contents.push({ role: "user", parts: [{ text: prompt }] });

  const { response, data } = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": key
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig: {
          temperature: 0.5,
          maxOutputTokens: 240
        }
      })
    },
    Math.min(GEMINI_TIMEOUT_MS, timeoutMs)
  );

  if (!response.ok) {
    const status = Number(response.status);
    console.error("Gemini request failed with HTTP", status);
    if (status === 401 || status === 403) throw new Error("GEMINI_KEY_REJECTED");
    if (status === 429) throw new Error("GEMINI_QUOTA");
    throw new Error("GEMINI_REQUEST_FAILED");
  }

  const candidate = data?.candidates?.[0];
  const answer = (candidate?.content?.parts || [])
    .map(part => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();

  if (!answer) {
    if (data?.promptFeedback?.blockReason) throw new Error("GEMINI_BLOCKED");
    throw new Error("GEMINI_EMPTY_RESPONSE");
  }
  if (candidate?.finishReason === "MAX_TOKENS") {
    console.warn("Gemini reached the output token limit.");
  }
  return answer;
}

function errorForUser(error) {
  switch (error?.message) {
    case "MISSING_GEMINI_KEY":
      return "Сервер пока не настроен. Проверьте переменную GEMINI_API_KEY в настройках Vercel.";
    case "GEMINI_KEY_REJECTED":
      return "Не удалось подключиться к Gemini. Проверьте API-ключ в настройках Vercel.";
    case "GEMINI_QUOTA":
      return "Сейчас превышен лимит запросов к Gemini. Попробуйте немного позже.";
    case "GEMINI_BLOCKED":
      return "Я не смогла обработать этот запрос. Попробуйте спросить иначе.";
    case "TIME_BUDGET_EXHAUSTED":
    case "AbortError":
      return "Не успела подготовить ответ. Попробуйте задать вопрос ещё раз, чуть короче.";
    default:
      return "Не получилось получить ответ от нейросети. Попробуйте ещё раз чуть позже.";
  }
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      service: "alice-gemini-serper",
      message: "Webhook is ready. Yandex Dialogs should send POST requests to /api."
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const startedAt = Date.now();
  const remainingMs = () => TOTAL_RESPONSE_BUDGET_MS - (Date.now() - startedAt);
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const text = String(body?.request?.command || body?.request?.original_utterance || "").trim();
  const oldHistory = safeHistory(body?.state?.session?.history);

  if (!text) {
    return res.status(200).json(aliceResponse(
      "Привет! Я могу ответить на вопрос или найти актуальную информацию. Что хочешь узнать?",
      false,
      oldHistory
    ));
  }

  try {
    let searchContext = "";
    const searchNeeded = shouldSearch(text, oldHistory);
    if (searchNeeded && process.env.SERPER_API_KEY) {
      // For follow-up questions, include the previous searched topic in the query.
      const searchQuery = buildSearchQuery(text, oldHistory);
      // Keep the search budget short because Alice expects a response within 4.5 seconds.
      searchContext = await searchWeb(searchQuery, Math.min(SERPER_TIMEOUT_MS, Math.max(0, remainingMs() - 3100)));
      if (!searchContext) {
        console.warn("Search intent detected, but no search results were available.");
      }
    }

    const answer = await askGemini(
      text,
      oldHistory,
      searchContext,
      Math.max(0, Math.min(GEMINI_TIMEOUT_MS, remainingMs() - 100))
    );

    const history = [
      ...oldHistory,
      { role: "user", text: text.slice(0, MAX_HISTORY_MESSAGE_CHARS) },
      { role: "model", text: answer.slice(0, MAX_HISTORY_MESSAGE_CHARS) }
    ].slice(-MAX_HISTORY_MESSAGES);

    return res.status(200).json(aliceResponse(answer, false, history));
  } catch (error) {
    const safeError = error?.message === "AbortError" ? "TIME_BUDGET_EXHAUSTED" : error;
    console.warn("Alice webhook returned a fallback response:", safeError?.message || "unknown error");
    return res.status(200).json(aliceResponse(errorForUser(safeError), false, oldHistory));
  }
}

export { aliceResponse, fitAliceText, isSearchIntent, isSearchFollowUp, shouldSearch, buildSearchQuery, safeHistory };
