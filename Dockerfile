# Build and test the extension without installing anything on the host:
#   docker build -t espresso-ext . && docker run --rm -v "$PWD/dist":/app/dist espresso-ext
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends zip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
CMD ["sh", "-c", "npm run typecheck && npm test && npm run package"]
