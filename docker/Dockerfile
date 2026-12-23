# Common base image for running multiple independent OpenCode agents
# connected natively to BotBrain Chat via bbchat-opencode-plugin.
FROM node:22-bookworm-slim

ARG OPENCODE_VERSION=v2.6.7
ARG TARGETARCH

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates git tar gzip && \
    rm -rf /var/lib/apt/lists/*

# Install official anomalyco/opencode native Linux binary
RUN case "${TARGETARCH}" in \
      arm64) OC_ARCH="arm64" ;; \
      amd64) OC_ARCH="x64" ;; \
      *) echo "Unsupported arch: ${TARGETARCH}" && exit 1 ;; \
    esac && \
    curl -fsSL "https://github.com/anomalyco/opencode/releases/download/${OPENCODE_VERSION}/opencode-linux-${OC_ARCH}.tar.gz" \
      -o /tmp/opencode.tar.gz && \
    tar -xzf /tmp/opencode.tar.gz -C /usr/local/bin && \
    chmod +x /usr/local/bin/opencode && \
    rm -f /tmp/opencode.tar.gz && \
    opencode --version

WORKDIR /opt/bbchat-opencode
COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY skills ./skills
COPY tests ./tests
COPY docker/boot-with-bbchat.sh /usr/local/bin/boot-with-bbchat.sh

RUN chmod +x /opt/bbchat-opencode/bin/bbchat-opencode.mjs /usr/local/bin/boot-with-bbchat.sh && \
    ln -sf /opt/bbchat-opencode/bin/bbchat-opencode.mjs /usr/local/bin/bbchat-opencode && \
    node --test tests/*.test.mjs

ENV HOME=/agent-data/home
ENV OPENCODE_URL=http://127.0.0.1:4096
ENV BBCHAT_SESSIONS_FILE=/agent-data/sessions.json

ENTRYPOINT ["/usr/local/bin/boot-with-bbchat.sh"]
