# Пам'ятка: як випускати нові версії Atoll

Коротко: **пишеш зміни в `CHANGELOG.md` → `npm version minor` → `git push --follow-tags`**. Решту роблять GitHub Actions і сама програма.

```
CHANGELOG.md [Unreleased]
        │  npm version minor
        ▼
CHANGELOG.md [1.2.0] + тег v1.2.0 ──git push──▶ GitHub Actions
                                                   │  npm run release
                                                   ▼
                        Реліз v1.2.0: Atoll-Setup-1.2.0.exe, latest.yml, blockmap
                        + опис = секція [1.2.0] з CHANGELOG.md
                                                   │
                                                   ▼
            Встановлений Atoll під час запуску бачить нову версію → завантажує у фоні →
            сповіщення в острівці «Що нового» → встановлення після перезапуску
```

---

## 1. Під час роботи: записуй зміни

Кожну помітну зміну одразу дописуй у `CHANGELOG.md`, розділ **`## [Unreleased]`**:

```markdown
## [Unreleased]

### Додано
- Регулятор гучності в острівці.

### Змінено
- Сповіщення тепер показуються 6 секунд замість 5.

### Виправлено
- Обкладинка Spotify не завантажувалася.

### Видалено
- Застарілий пункт меню «…».
```

Пиши **для користувача**, а не для себе: «Додано регулятор гучності», а не «рефакторинг updater.js». Саме цей текст люди побачать у вікні «Що нового» і на сторінці релізу.

## 2. Обери номер версії (SemVer)

| Команда | Приклад | Коли |
|---|---|---|
| `npm version patch` | 1.2.0 → 1.2.1 | лише виправлення помилок |
| `npm version minor` | 1.2.1 → 1.3.0 | нові можливості, сумісні зі старими налаштуваннями |
| `npm version major` | 1.3.0 → 2.0.0 | великі зміни, що ламають звичну поведінку чи дані |

## 3. Випуск

```powershell
cd C:\Users\devfu\Documents\MyLand

# 1) перевір, що все працює
npm start

# 2) закоміть усі зміни (разом із CHANGELOG.md)
git add .
git commit -m "Короткий опис"

# 3) підніми версію — автоматично:
#    • перевіряє, що [Unreleased] не порожній (інакше зупиняється, версію не змінює)
#    • змінює version у package.json
#    • переносить [Unreleased] у секцію «## [1.3.0] — дата»
#    • робить коміт і тег v1.3.0
npm version minor

# 4) надішли коміт і тег — це запускає збірку
git push --follow-tags
```

## 4. Перевір реліз

1. GitHub → вкладка **Actions** → завдання **Release** має стати зеленим ✓ (≈ 5–10 хв).
2. GitHub → **Releases** → `v1.3.0`:
   - файли: `Atoll-Setup-1.3.0.exe`, `latest.yml`, `Atoll-Setup-1.3.0.exe.blockmap`;
   - опис = секція версії з `CHANGELOG.md`.
3. На своєму комп'ютері: встановлений Atoll → **Налаштування → Про програму → Перевірити** → має знайти нову версію, показати «Що нового» і запропонувати «Встановити й перезапустити». Або просто перезапусти Atoll — перевірка відбувається при кожному запуску.

## Як потрапляє «що нового» в реліз

- `build/release-notes.js` бере з `CHANGELOG.md` секцію поточної версії (з `package.json`) і пише її в `build/release-notes.md`.
- `package.json → build.releaseInfo.releaseNotesFile` кладе цей текст у `latest.yml` — звідти його бере програма для нової версії.
- Скрипт `npm run release` (його запускає GitHub Actions) спершу готує опис, потім збирає й публікує.
- electron-builder створює реліз **без опису**, тому останній крок `release.yml` записує його командою
  `gh release edit vX.Y.Z --notes-file build/release-notes.md`.
- Atoll показує той самий текст:
  - для **нової** версії — з даних оновлення (electron-updater бере опис із GitHub);
  - для **встановленої** — запитом до GitHub API (`/releases/tags/vX.Y.Z`).

Помилився в описі вже опублікованого релізу? Просто відредагуй його на GitHub (Releases → ✏️ Edit). Програма підхопить новий текст, бо читає його з GitHub. Не забудь виправити й `CHANGELOG.md`.

> Альтернатива: кнопка **Generate release notes** на GitHub збирає опис із назв pull request'ів і комітів. Для Atoll краще CHANGELOG — текст пишеться для людей, а не з комітів.

## Якщо щось пішло не так

| Ситуація | Що робити |
|---|---|
| `npm version` каже, що `[Unreleased]` порожній | Опиши зміни в `CHANGELOG.md`, закоміть, повтори `npm version`. Версія при цьому **не** змінювалася. |
| `npm version`: «Git working directory not clean» | Спершу закоміть усі зміни (`git add . && git commit`). |
| Actions: «Тег … не збігається з версією …» | Тег створено вручну з іншим номером. Видали тег (нижче) і випускай через `npm version`. |
| Actions: помилка на `npm ci` | `package-lock.json` застарів: `npm install`, закоміть `package-lock.json`, випусти **наступну** patch-версію. |
| Actions: `403` під час публікації | Репозиторій → Settings → Actions → General → Workflow permissions → **Read and write**. |
| Збірка впала, треба перевипустити ту саму версію | `git tag -d v1.3.0` → `git push origin :refs/tags/v1.3.0` → видали чернетку релізу на GitHub, якщо є → виправ → `git tag v1.3.0` → `git push origin v1.3.0`. |
| У релізі виявилася помилка | Не видаляй реліз — випусти виправлення: допиши в `[Unreleased]` → `npm version patch` → push. Користувачі оновляться до нього. |
| На сторінці релізу замість опису лише `vX.Y.Z` / `X.Y.Z` | Не спрацював крок «Записати опис релізу». Виправ вручну: `npm run release-notes`, потім `gh release edit vX.Y.Z --notes-file build/release-notes.md` (або встав текст через ✏️ Edit на GitHub). |
| Опис релізу загальний («Повний перелік змін — у CHANGELOG.md») | У `CHANGELOG.md` не було секції цієї версії. Відредагуй опис релізу на GitHub вручну. |

## Корисне

- **Чернетки замість одразу опублікованих релізів:** у `package.json → build.publish` постав `"releaseType": "draft"`. Тоді Actions створює чернетку, а користувачі побачать оновлення лише після **Publish release** на GitHub.
- **Випуск без Actions, зі свого комп'ютера:** створи токен (GitHub → Settings → Developer settings → Fine-grained tokens, доступ лише до репозиторію Atoll, *Contents: Read and write*), потім:
  ```powershell
  $env:GH_TOKEN = "токен"
  npm run release
  ```
  Токен ніде не зберігай у файлах проєкту.
- **Не видаляй старі релізи** — встановлені копії старих версій оновлюються, порівнюючи себе з останнім `latest.yml`.
- **Підпис коду** прибирає попередження SmartScreen. Коли буде сертифікат: секрети `CSC_LINK` і `CSC_KEY_PASSWORD` у GitHub, і `win.signAndEditExecutable: true` у `package.json`.
- Сценарій збірки: `.github/workflows/release.yml`. Він запускається на тегах `v*`, перевіряє, що тег збігається з версією в `package.json`, і виконує `npm run release`.

## Чек-лист випуску

- [ ] Усе працює в `npm start`
- [ ] Зміни описані в `CHANGELOG.md → [Unreleased]` людською мовою
- [ ] Усе закомічено
- [ ] `npm version patch|minor|major`
- [ ] `git push --follow-tags`
- [ ] Actions — зелений ✓
- [ ] На сторінці релізу є `.exe`, `latest.yml`, `.blockmap` і правильний опис
- [ ] Встановлений Atoll знаходить оновлення і показує «Що нового»
