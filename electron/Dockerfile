# Electron builds require native desktop toolchains; use this Dockerfile to run the bundled web/backend server in containers.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /usr/src/app
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev
COPY backend/ ./backend/
COPY electron/frontend-dist/ ./backend/dist/
EXPOSE 3001
USER node
CMD ["node", "backend/src/index.js"]
