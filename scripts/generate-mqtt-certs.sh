#!/usr/bin/env bash
set -euo pipefail

CERT_DIR="$(dirname "$0")/../infrastructure/mqtt/certs"
mkdir -p "$CERT_DIR"

openssl genrsa -out "$CERT_DIR/ca.key" 4096
openssl req -x509 -new -nodes -key "$CERT_DIR/ca.key" -sha256 -days 3650 \
  -subj "/CN=WashFlow-BD-MQTT-CA" -out "$CERT_DIR/ca.crt"

openssl genrsa -out "$CERT_DIR/server.key" 2048
openssl req -new -key "$CERT_DIR/server.key" \
  -subj "/CN=mqtt.washflow.local" -out "$CERT_DIR/server.csr"

openssl x509 -req -in "$CERT_DIR/server.csr" -CA "$CERT_DIR/ca.crt" -CAkey "$CERT_DIR/ca.key" \
  -CAcreateserial -out "$CERT_DIR/server.crt" -days 825 -sha256

echo "Generated MQTT TLS certificates in $CERT_DIR"
