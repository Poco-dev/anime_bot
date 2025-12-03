const { Telegraf } = require("telegraf");
const axios = require("axios");
const NodeCache = require("node-cache");
const { transliterate } = require("transliteration");
const similarity = require("string-similarity");
const translate = require("google-translate-api-x");

// Настройки
const BOT_TOKEN = "your_bot_token";
const ANILIST_API_URL = "https://graphql.anilist.co";

// Инициализация
const bot = new Telegraf(BOT_TOKEN);
const gameCache = new NodeCache({ stdTTL: 60 * 10 }); // Кэш игр на 10 минут
const translationCache = new NodeCache({ stdTTL: 60 * 60 }); // Кэш переводов на 1 час

// Функция перевода с обработкой ошибок
async function safeTranslate(text) {
  if (!text || typeof text !== "string") return text;

  try {
    // Проверяем кэш
    if (translationCache.has(text)) {
      return translationCache.get(text);
    }

    // Определяем язык
    const isRussian = /[а-яё]/i.test(text);
    const result = await translate(text, {
      to: isRussian ? "en" : "ru",
      from: isRussian ? "ru" : "en",
    });

    // Сохраняем в кэш
    translationCache.set(text, result.text);
    return result.text;
  } catch (error) {
    console.error("Translation error:", error);
    return text; // Возвращаем оригинал при ошибке
  }
}

// Получение случайного аниме с обработкой ошибок
async function getRandomAnime() {
  try {
    const query = `
      query {
        Page(page: ${Math.floor(Math.random() * 10)}, perPage: 50) {
          media(type: ANIME, sort: POPULARITY_DESC) {
            title { romaji english }
            description
            coverImage { large }
          }
        }
      }
    `;

    const { data } = await axios.post(ANILIST_API_URL, { query });
    console.log(data);
    if (!data?.data?.Page?.media) {
      throw new Error("Invalid AniList response");
    }

    const animeList = data.data.Page.media.filter(
      (anime) => anime.coverImage?.large && anime.description
    );

    if (animeList.length === 0) {
      throw new Error("No anime found");
    }

    return animeList[Math.floor(Math.random() * animeList.length)];
  } catch (error) {
    console.error("Error fetching anime:", error.message);
    return null;
  }
}

// Проверка ответа
async function isAnswerCorrect(userInput, correctTitle) {
  try {
    // Нормализация
    const normalize = (str) =>
      str
        .toLowerCase()
        .replace(/[^a-zа-яё]/g, "")
        .replace(/\s+/g, " ");

    // Все варианты для сравнения
    const variants = [
      correctTitle,
      await safeTranslate(correctTitle),
      transliterate(correctTitle),
      await safeTranslate(userInput),
      transliterate(userInput),
    ].filter(Boolean);
    console.log(variants);
    const userNormalized = normalize(userInput);

    return variants.some((variant) => {
      const variantNormalized = normalize(variant);

      // Точное совпадение
      if (userNormalized === variantNormalized) return true;

      // Частичное совпадение (минимум 4 символа)
      if (
        userNormalized.length >= 4 &&
        variantNormalized.includes(userNormalized)
      ) {
        return true;
      }

      // Схожесть строк
      return (
        similarity.compareTwoStrings(userNormalized, variantNormalized) > 0.7
      );
    });
  } catch (error) {
    console.error("Answer check error:", error);
    return false;
  }
}

// Команда /start
bot.start((ctx) => {
  ctx.replyWithMarkdown(
    `🎌 *Угадай аниме!*\n\n` +
      `Я показываю описание и картинку, а ты угадываешь название.\n` +
      `Можно отвечать на *русском* или *английском*.\n\n` +
      `🔹 Напиши /guess чтобы начать!`
  );
});

// Команда /guess
bot.command("guess", async (ctx) => {
  console.log(ctx.update.message.from);

  try {
    const anime = await getRandomAnime();
    if (!anime) {
      return ctx.reply("⚠️ Не удалось загрузить аниме. Попробуйте ещё раз!");
    } else {
      console.log(anime);
    }

    const title = anime.title.romaji || anime.title.english;
    gameCache.set(ctx.chat.id, title);

    const description =
      anime.description
        .replace(/<[^>]*>/g, "") // Удаляем HTML-теги
        .substring(0, 200) + "...";

    await ctx.replyWithPhoto(
      { url: anime.coverImage.large },
      { caption: `📝 ${description}\n\nУгадай аниме!` }
    );
  } catch (error) {
    console.error("Guess command error:", error);
    ctx.reply("⚠️ Произошла ошибка. Попробуйте ещё раз!");
  }
});

// Обработка ответов
bot.on("text", async (ctx) => {
  try {
    if (ctx.message.text.startsWith("/")) {
      console.log(ctx);
      return;
    }

    const correctTitle = gameCache.get(ctx.chat.id);
    if (!correctTitle) return;

    const isCorrect = await isAnswerCorrect(ctx.message.text, correctTitle);
    const translatedTitle = await safeTranslate(correctTitle);

    if (isCorrect) {
      await ctx.reply(`✅ *Верно!* Это "${correctTitle}"`, {
        parse_mode: "Markdown",
      });
      gameCache.del(ctx.chat.id);
    } else {
      await ctx.reply("❌ Неверно. Попробуйте ещё раз!");
    }
  } catch (error) {
    console.error("Text handler error:", error);
  }
});

// Обработка ошибок бота
bot.catch((err) => {
  console.error("Bot error:", err);
});

// Запуск бота
bot
  .launch()
  .then(() => console.log("🤖 Бот запущен"))
  .catch((err) => console.error("Ошибка запуска:", err));

// Graceful shutdown
process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
