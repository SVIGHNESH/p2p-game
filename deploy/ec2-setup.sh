#!/usr/bin/env bash
# One-time host setup for Ubuntu 24.04 on EC2. Run as a sudo-capable user:
#   curl -fsSL https://raw.githubusercontent.com/SVIGHNESH/gamep2p/main/deploy/ec2-setup.sh | bash
# Afterwards: fill /opt/gamep2p/.env, then `cd /opt/gamep2p && docker compose up -d`.
# Security group must allow: 80/tcp, 443/tcp+udp, 3478/tcp+udp, 5349/tcp, 49152-49999/udp.
set -euo pipefail

REPO_RAW=${REPO_RAW:-https://raw.githubusercontent.com/SVIGHNESH/gamep2p/main/deploy}
DIR=/opt/gamep2p

sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo usermod -aG docker "$USER"

sudo mkdir -p "$DIR"
sudo chown "$USER" "$DIR"
for f in docker-compose.yml Caddyfile turnserver.conf .env.example; do
  curl -fsSL "$REPO_RAW/$f" -o "$DIR/$f"
done
[ -f "$DIR/.env" ] || cp "$DIR/.env.example" "$DIR/.env"

# Values the compose file needs; EIP/PRIVATE_IP are read from instance metadata (IMDSv2).
TOKEN=$(curl -sX PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
PUBLIC=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4 || true)
PRIVATE=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/local-ipv4 || true)
sed -i "s/^EIP=.*/EIP=${PUBLIC}/; s/^PRIVATE_IP=.*/PRIVATE_IP=${PRIVATE}/" "$DIR/.env"
grep -q 'change-me' "$DIR/.env" && sed -i "s/^TURN_SECRET=.*/TURN_SECRET=$(openssl rand -hex 32)/" "$DIR/.env"

echo
echo "Docker installed. Edit $DIR/.env (set DOMAIN, verify EIP/PRIVATE_IP), then:"
echo "  cd $DIR && docker compose up -d"
echo "Log out and back in for docker group membership to apply."
