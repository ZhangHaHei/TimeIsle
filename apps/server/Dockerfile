FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
RUN npm ci --no-audit --no-fund
COPY tsconfig.json bundle.mjs ./
COPY apps/client/index.html apps/client/
COPY apps/client/src/ apps/client/src/
COPY apps/client/src-tauri/tauri.conf.json apps/client/src-tauri/
RUN npm run build

FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 TIMEISLE_DB=/data/workspace.sqlite TIMEISLE_SERVE_WEB=1
COPY apps/server/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && mkdir -p /data && chown 10001:10001 /data
COPY apps/server/workspace.py apps/server/pairing.py apps/server/image_parts.py apps/server/originals.py apps/server/copy_workspace.py apps/server/
COPY --from=build /app/apps/client/dist/ apps/client/dist/
USER 10001:10001
EXPOSE 8765
CMD ["python","-m","uvicorn","workspace:factory","--factory","--app-dir","apps/server","--host","0.0.0.0","--port","8765","--no-access-log"]
