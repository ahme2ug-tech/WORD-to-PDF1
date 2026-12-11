FROM node:20-bookworm-slim

# LibreOffice Writer + fonts (Carlito/Caladea are metric-compatible with Calibri/Cambria)
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer libreoffice-core \
      fonts-liberation fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .

ENV NODE_ENV=production \
    HOME=/tmp
USER node
EXPOSE 3000
CMD ["node", "server.js"]
