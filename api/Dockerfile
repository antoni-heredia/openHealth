# The api: Node 24 (node:sqlite and TypeScript type stripping built in). Build from the repository
# root: core/ is shared with the app.
FROM node:24-alpine
# poppler-utils: pdftotext, to read the text of a lab's PDF (api/labs.js)
RUN apk add --no-cache su-exec poppler-utils
WORKDIR /app
COPY api/package.json api/package-lock.json api/
RUN cd api && npm ci --omit=dev && npm cache clean --force
COPY api/ api/
COPY core/ core/
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
RUN chmod +x api/entrypoint.sh
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
ENTRYPOINT ["api/entrypoint.sh"]
CMD ["node", "api/server.js"]
