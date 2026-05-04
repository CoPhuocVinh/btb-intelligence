FROM node:18-bullseye

WORKDIR /app
RUN corepack enable

COPY package.json yarn.lock* .yarnrc.yml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

RUN yarn install --immutable
RUN yarn workspace @btb/web build

CMD ["yarn", "workspace", "@btb/web", "start"]
