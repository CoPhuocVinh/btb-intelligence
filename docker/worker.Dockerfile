FROM node:18-bullseye

WORKDIR /app

RUN apt-get update && apt-get install -y \
    wget \
    gnupg \
    ca-certificates \
    xvfb \
    libnss3 \
    libatk-bridge2.0-0 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    libgbm1 \
    libpangocairo-1.0-0 \
    libasound2 \
    libgtk-3-0 \
    fonts-liberation \
    && if [ "$(dpkg --print-architecture)" = "amd64" ]; then \
      wget -q -O - https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-linux-signing-keyring.gpg \
      && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-linux-signing-keyring.gpg] http://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
      && apt-get update \
      && apt-get install -y google-chrome-stable; \
    else \
      apt-get install -y chromium; \
    fi \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable

COPY package.json yarn.lock* .yarnrc.yml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY data/vinh-captcha-exts ./data/vinh-captcha-exts

RUN yarn install --immutable

CMD ["sh", "-lc", "(while true; do if ! pgrep -x Xvfb >/dev/null 2>&1; then rm -f /tmp/.X99-lock /tmp/.X11-unix/X99; Xvfb :99 -screen 0 1280x1024x24 -nolisten tcp >/tmp/xvfb.log 2>&1 & fi; sleep 5; done) & sleep 1; export DISPLAY=:99; yarn workspace @btb/worker start"]
