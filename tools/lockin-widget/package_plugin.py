"""Build and verify the staging archive. Run from the checkout root."""

import json
from io import BytesIO
from PIL import Image
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from jsonschema import validate

ROOT = Path("plugins/lockin")
FILES = {"mcp.json", "plugin.json", "assets/light.png", "assets/dark.png"}
TOOLS = {
    "search_public_content",
    "list_academic_programs",
    "list_subjects",
    "list_available_sheets",
    "get_public_sheet_metadata",
    "get_platform_features",
    "get_access_policy",
    "search_help_center",
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def build():
    archive = Path("Lock-in-staging.zip")
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as z:
        for name in sorted(FILES):
            z.write(ROOT / name, name)
    with ZipFile(archive) as z:
        require(set(z.namelist()) == FILES and not z.testzip(), "Invalid ZIP")
        plugin = json.loads(z.read("plugin.json"))
        mcp = json.loads(z.read("mcp.json"))
        require(list(mcp["mcpServers"]) == ["lockin"], "Expected one remote MCP")
        server = mcp["mcpServers"]["lockin"]
        require(
            server
            == {
                "type": "streamable-http",
                "url": "https://staging.lockin.ly/mcp",
                "extensions": {"com.openai": {"auth": {"type": "none"}}},
            },
            "Unexpected endpoint or authentication",
        )
        # The generic MCP schema is closed. Validate the documented OpenAI
        # extension above, then validate the remaining core in memory only.
        del server["extensions"]
        for kind, doc in (("plugin", plugin), ("mcp", mcp)):
            schema = json.loads(Path(f"{kind}.schema.json").read_bytes())
            require(schema["$id"] == doc["$schema"], "Schema version mismatch")
            validate(doc, schema)
        config = plugin["extensions"]["com.openai"]
        listing = config["interface"]
        for field, limit in {
            "displayName": 30,
            "shortDescription": 30,
            "developerName": 80,
            "longDescription": 4000,
        }.items():
            require(
                0 < len(listing[field].strip()) <= limit and "\n" not in listing[field],
                field,
            )
        require(listing["category"] == "Education & Research", "Incorrect category")
        prompts = listing["defaultPrompt"]
        require(
            len(set(prompts)) == len(prompts) <= 3
            and all(
                0 < len(x) <= 128 and "@" not in x and "\n" not in x for x in prompts
            ),
            "Invalid starter prompts",
        )
        for field in (
            "websiteURL",
            "supportURL",
            "privacyPolicyURL",
            "termsOfServiceURL",
        ):
            require(
                listing[field].startswith("https://lockin.ly/")
                and len(listing[field]) <= 1024,
                field,
            )
        require(
            config["review"]["commerce"] is False
            and config["publication"]["release_notes"],
            "Review metadata",
        )
        for field in ("composerIcon", "composerIconDark", "logo", "logoDark"):
            icon = config["interface"][field].removeprefix("./")
            image = z.read(icon)
            require(len(image) <= 5 * 1024 * 1024, "Oversized branding asset")
            with Image.open(BytesIO(image)) as asset:
                require(
                    asset.format == "PNG" and 48 <= asset.width == asset.height <= 4096,
                    "Bad icon",
                )
                asset.load()
        cases = config["review"]["test_cases"]
        require(
            len(cases["positive"]) == 5 and len(cases["negative"]) == 3,
            "Missing review cases",
        )
        for case in cases["positive"]:
            require(
                set(case["tools_triggered"].split(", ")) <= TOOLS, "Unknown review tool"
            )
    print(
        "Verified ZIP layout, schemas, OpenAI no-auth profile, icons and review tools"
    )


if __name__ == "__main__":
    build()
