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

# The Acton installer does not always ship the ~/.acton/bin/env stub that
# setup-toolchain.sh sources at the end; pre-create a stub (PATH is already
# set below) so the check passes and `source` is a no-op.
RUN mkdir -p /root/.acton/bin && printf 'export PATH="/root/.acton/bin:$PATH"\n' > /root/.acton/bin/env

# Install the Acton CLI pinned in tolk/Acton.toml, refresh the stdlib,
# then build and verify the Tolk contracts.
ENV PATH="/root/.acton/bin:${PATH}"
RUN ./scripts/setup-toolchain.sh \
    && npm run build \
    && npm run deployment:check

CMD ["npm", "run", "deployment:preflight"]
