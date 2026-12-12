FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-venv python3-dev python3-pip build-essential cmake git ca-certificates curl \
    libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --omit=dev
COPY src/ src/
COPY electron/ electron/
COPY tools/ tools/
COPY start.sh LICENSE THIRD_PARTY_NOTICES.md ./
ENV ARDY_ROOT=/data/ardy-engine HF_HOME=/data/ardy-engine/hf-cache \
    ARDY_TEXT_ENCODER=nf4 TEXT_ENCODER_DEVICE=cuda \
    PYTHONUNBUFFERED=1 HOST=0.0.0.0 PORT=8787 \
    ARDY_URL=http://127.0.0.1:2337 JEV_ENABLED=false
EXPOSE 8787
ENTRYPOINT ["bash", "/app/tools/docker-start.sh"]
