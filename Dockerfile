FROM node:24-bookworm-slim
WORKDIR /app
RUN npm install -g pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && mkdir -p data && chown node:node data
USER node
CMD ["sh","-c","node --import tsx cli.ts migrate && node node_modules/next/dist/bin/next start -H 0.0.0.0"]
