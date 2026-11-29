# QUASAR — reproducible build & verification image (Tolk/Acton contracts).
# The image builds the contracts and runs the deployment preflight checks.
# It never signs transactions and holds no wallet material.
FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# Install the Acton CLI pinned in tolk/Acton.toml (setup-toolchain.sh prints
# a hint to source ~/.acton/bin/env, so we export PATH explicitly), refresh
# the stdlib, then build and verify the Tolk contracts.
ENV PATH="/root/.acton/bin:${PATH}"
RUN ./scripts/setup-toolchain.sh \
    && npm run build \
    && npm run deployment:check

CMD ["npm", "run", "deployment:preflight"]
