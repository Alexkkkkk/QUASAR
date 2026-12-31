# QUASAR — reproducible build & verification image (Tolk/Acton contracts).
# The image builds the contracts and runs the deployment preflight checks.
# It never signs transactions and holds no wallet material.
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e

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

# Install the Acton CLI pinned in tolk/Acton.toml and refresh the stdlib.
# The deployment preflight below owns the single full build and verification
# pass; keeping one owner avoids compiling the contracts twice in the image.
ENV PATH="/root/.acton/bin:${PATH}"
# The FULL deployment preflight runs at image build time (issue #387): building
# the image must prove that the reviewed build-hashes.json matches the freshly
# built artifacts and that every check behind the preflight (security
# invariants, ABI snapshots, dApp opcodes, deployment metadata) passes against
# the image contents — not only when the container is started.
RUN ./scripts/setup-toolchain.sh \
    && npm run deployment:preflight

CMD ["npm", "run", "deployment:preflight"]
