# ⚡ PulseChat — Инструкция по запуску

## 🏠 Локальный запуск (тест на своём компьютере)

```bash
# 1. Установи Node.js (если нет) — https://nodejs.org (LTS версия)

# 2. Перейди в папку проекта
cd pulsechat

# 3. Установи зависимости
npm install

# 4. Запусти сервер
npm start

# 5. Открой браузер
# http://localhost:3000
```

---

## 🌐 Деплой на хостинг (чтобы друзья могли подключиться)

### Вариант 1 — Railway.app (РЕКОМЕНДУЮ, бесплатно)

1. Зарегистрируйся на https://railway.app
2. Нажми **"New Project"** → **"Deploy from GitHub"**
3. Залей код на GitHub (или используй Railway CLI)
4. Railway сам установит зависимости и запустит
5. Получи URL типа `https://pulsechat.up.railway.app`

```bash
# Railway CLI
npm install -g @railway/cli
railway login
railway init
railway up
```

### Вариант 2 — Render.com (бесплатно)

1. Зарегистрируйся на https://render.com
2. **"New"** → **"Web Service"** → подключи GitHub репозиторий
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Получи URL типа `https://pulsechat.onrender.com`

> ⚠️ Бесплатный tier на Render засыпает после 15 мин неактивности

### Вариант 3 — VPS (DigitalOcean, Hetzner, Timeweb)

```bash
# На сервере Ubuntu:
sudo apt update && sudo apt install nodejs npm nginx -y

# Установи PM2 для фонового запуска
npm install -g pm2

# Залей файлы (через git или scp)
git clone https://github.com/ВАШ_РЕПО pulsechat
cd pulsechat
npm install

# Запусти через PM2
pm2 start server/index.js --name pulsechat
pm2 save
pm2 startup

# Настрой Nginx (обратный прокси)
sudo nano /etc/nginx/sites-available/pulsechat
```

```nginx
server {
    listen 80;
    server_name ВАШ_ДОМЕН.com;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/pulsechat /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# HTTPS (обязательно для WebRTC звонков!)
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d ВАШ_ДОМЕН.com
```

---

## 📞 Как работают звонки между людьми

PulseChat использует **WebRTC** — технологию прямых P2P звонков через браузер:

1. **Регистрируетесь** оба на одном сервере
2. **Находите друга** через поиск по юзернейму
3. **Добавляете в друзья** (кнопка "+ Друг" в поиске)
4. **Нажимаете 📞** в шапке чата
5. Браузер запросит доступ к микрофону/камере
6. Звонок идёт напрямую P2P через WebRTC

> ⚠️ **HTTPS обязателен** для WebRTC! На localhost работает, на хостинге нужен SSL сертификат (certbot бесплатно).

---

## 🔧 Переменные окружения

Создай файл `.env` в папке проекта:

```env
PORT=3000
JWT_SECRET=замени_на_случайную_строку_минимум_32_символа
```

На Railway/Render добавляй переменные в настройках проекта.

---

## 📁 Структура файлов

```
pulsechat/
├── server/
│   └── index.js          ← Бэкенд (Node.js + Socket.io)
├── public/
│   └── index.html        ← Фронтенд (всё в одном файле)
├── package.json
└── DEPLOY.md             ← Эта инструкция
```

---

## ✅ Чеклист перед запуском

- [ ] Node.js установлен (`node --version`)
- [ ] `npm install` выполнен
- [ ] Сервер запущен (`npm start`)
- [ ] Открыл http://localhost:3000
- [ ] Зарегистрировался
- [ ] Попросил друга зарегистрироваться на том же URL
- [ ] Нашёл друга через поиск
- [ ] Отправил заявку в друзья
- [ ] Написал сообщение и позвонил!

---

## 💡 Советы

- База данных SQLite хранится в `server/pulsechat.db` — не удаляй!
- Аватарки хранятся в `public/uploads/`
- Для бэкапа скопируй `pulsechat.db` и папку `uploads/`
- Для продакшена смени `JWT_SECRET` на случайную строку!
