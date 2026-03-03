FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

# Base tooling
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates curl git bash \
    nodejs npm \
  && rm -rf /var/lib/apt/lists/*

# Upgrade Node to modern LTS via npm (simple + good enough for this container)
RUN npm i -g n \
  && n 22 \
  && npm i -g npm@latest \
  && hash -r

# Install db9 CLI
RUN curl -fsSL https://staging.db9.ai/install | sh

WORKDIR /app

# Keep image minimal; project mounted at runtime.
CMD ["bash"]
