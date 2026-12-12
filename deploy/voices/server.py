"""Entry point: python server.py (environment in README.md)."""
import os
import sys

from app import Config, VoicesApp


def main():
    config = Config()
    if len(config.token) < 32:
        sys.exit("VOICES_SERVICE_TOKEN must be at least 32 characters")
    from engine import OpenVoiceEngine

    engine = OpenVoiceEngine(
        os.environ.get("OPENVOICE_DIR", "/opt/openvoice"),
        os.environ.get("CONVERTER_DIR", "/opt/converter"),
        config.threads,
    )
    server = VoicesApp(config, engine).make_server()
    print(f"voices service listening on {config.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
