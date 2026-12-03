"""
Extract equipment skin sprites from Unity asset bundles.

Usage:
    python scripts/extract_equip_skin_sprites.py            # incremental (skip existing)
    python scripts/extract_equip_skin_sprites.py --force     # re-extract all

The WSL data pipeline runs it every time (script_for_processing.sh §10, after
equip_skin_template is staged) with WSL paths:
    --bundles <AssetBundles> --skins output/equip/equip_skin_template.json
    --out <data_for_toy>/equip_skin_sprites
Incremental, so a run only touches skins that have no sprite yet.

Requires: pip install UnityPy Pillow

Sources (in priority order):
  1. item/{name}           - Prefab bundles (may embed Texture2D)
  2. artresource/item/bulletall/{name} - Shared texture bundles
  3. chargo/{name}         - Aircraft skin models (feiji_*)
  4. bulletall/{name}      - Additional texture bundles

Output: C:/Users/jayle/Documents/GitHub/data_for_toy/equip_skin_sprites/
"""

import json
import os
import sys
import argparse
from pathlib import Path
from collections import Counter

try:
    import UnityPy
    from PIL import Image
    # Same pin as the downloader (azlassets/imgrecon.py): KR bundles carry a
    # stripped Unity version that UnityPy refuses without a fallback.
    UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.51f1"
except ImportError:
    print("ERROR: UnityPy and Pillow not installed. Run: pip install UnityPy Pillow")
    sys.exit(1)

# === Configuration ===
BUNDLE_BASE = "//wsl.localhost/Ubuntu/home/jay/play/azurlane/AzurLane-AssetDownloader/ClientAssets/KR/AssetBundles"
SKIN_JSON = "public/data/equip/equip_skin_template.json"
OUTPUT_DIR = "C:/Users/jayle/Documents/GitHub/data_for_toy/equip_skin_sprites"

SEARCH_DIRS = [
    "item",                         # Prefab bundles (embedded textures)
    "artresource/item/bulletall",   # Shared texture bundles
    "chargo",                       # Aircraft models
    "bulletall",                    # Additional textures
]


def find_bundle(name: str) -> str | None:
    """Find the bundle file for a given asset name (case-insensitive)."""
    for subdir in SEARCH_DIRS:
        path = os.path.join(BUNDLE_BASE, subdir, name)
        if os.path.exists(path):
            return path
        # Try lowercase
        path_lower = os.path.join(BUNDLE_BASE, subdir, name.lower())
        if os.path.exists(path_lower):
            return path_lower
    return None


def parse_spine_atlas(atlas_text: str) -> list:
    """
    Parse a Spine atlas file and return list of frame dicts.
    Each frame: { name, x, y, width, height, rotate }
    """
    frames = []
    lines = atlas_text.strip().split("\n")
    i = 0
    # Skip header lines (texture filename, size, format, filter, repeat)
    while i < len(lines):
        line = lines[i].strip()
        if line.startswith("size:") or line.startswith("format:") or \
           line.startswith("filter:") or line.startswith("repeat:") or \
           line.endswith(".png") or line == "":
            i += 1
            continue
        break

    # Parse frames
    while i < len(lines):
        line = lines[i]
        # Frame name: non-indented line that isn't a header
        if line and not line.startswith(" ") and not line.startswith("\t"):
            frame = {"name": line.strip()}
            i += 1
            # Read frame properties (indented lines)
            while i < len(lines) and (lines[i].startswith("  ") or lines[i].startswith("\t")):
                prop = lines[i].strip()
                if prop.startswith("rotate:"):
                    frame["rotate"] = prop.split(":")[1].strip().lower() == "true"
                elif prop.startswith("xy:"):
                    parts = prop.split(":")[1].strip().split(",")
                    frame["x"] = int(parts[0].strip())
                    frame["y"] = int(parts[1].strip())
                elif prop.startswith("size:"):
                    parts = prop.split(":")[1].strip().split(",")
                    frame["width"] = int(parts[0].strip())
                    frame["height"] = int(parts[1].strip())
                i += 1
            if "x" in frame and "width" in frame:
                frames.append(frame)
        else:
            i += 1

    return frames


def crop_first_frame(img, atlas_text: str):
    """
    Crop the first frame from a sprite sheet using atlas data.
    Returns cropped image, or original if atlas parsing fails.
    """
    try:
        frames = parse_spine_atlas(atlas_text)
        if not frames:
            return img

        frame = frames[0]
        x, y = frame["x"], frame["y"]
        w, h = frame["width"], frame["height"]
        rotated = frame.get("rotate", False)

        if rotated:
            # Spine atlas: sprite stored rotated 90° CCW in sheet.
            # Crop the rotated region (w/h swapped), then rotate 90° CW to restore.
            cropped = img.crop((x, y, x + h, y + w))
            cropped = cropped.transpose(Image.Transpose.ROTATE_270)
        else:
            cropped = img.crop((x, y, x + w, y + h))

        return cropped
    except Exception:
        return img


def get_atlas_from_bundle(name: str) -> str | None:
    """Try to find an atlas TextAsset in item/ or chargo/ bundle for this name."""
    for src_dir in ["item", "chargo"]:
        for variant in [name, name.lower()]:
            path = os.path.join(BUNDLE_BASE, src_dir, variant)
            if not os.path.exists(path):
                continue
            try:
                env = UnityPy.load(path)
                for obj in env.objects:
                    if obj.type.name == "TextAsset":
                        data = obj.read()
                        if data.m_Name.endswith(".atlas"):
                            script = data.m_Script
                            if isinstance(script, bytes):
                                script = script.decode("utf-8", errors="replace")
                            return script
            except Exception:
                continue
    return None


def sprite_image(env, name: str):
    """The image of the env's Sprite named `name` (case-blind), else its first
    Sprite: the rect the game draws. None for a Spine bundle (a .atlas
    TextAsset; main() crops those), when there is no Sprite, or when its
    texture is not loaded (it lives in a dependency bundle). Without this a
    sheet bundle yields its whole texture, and a prefab whose own texture is a
    particle yields that particle."""
    sprites, spine = [], False
    for obj in env.objects:
        if obj.type.name == "Sprite":
            sprites.append(obj)
        elif obj.type.name == "TextAsset" and obj.peek_name().endswith(".atlas"):
            spine = True
    if spine or not sprites:
        return None
    named = [s for s in sprites if s.peek_name().lower() == name.lower()]
    try:
        return (named or sprites)[0].read().image
    except Exception:
        return None


def env_atlas(env):
    """The env's first Spine .atlas TextAsset as text, or None."""
    for obj in env.objects:
        if obj.type.name == "TextAsset" and obj.peek_name().endswith(".atlas"):
            text = obj.read().m_Script
            return text if isinstance(text, str) else bytes(text).decode("utf-8", errors="replace")
    return None


def atlas_page(env):
    """Lowercase stem of the page texture the env's .atlas names (its first
    line), or None when the env has no atlas."""
    text = env_atlas(env)
    if text is None:
        return None
    first = next((line.strip() for line in text.splitlines() if line.strip()), "")
    return os.path.splitext(first)[0].lower()


def page_texture(env, page: str):
    """The image of the env's Texture2D named `page`, or None."""
    for obj in env.objects:
        if obj.type.name == "Texture2D" and obj.peek_name().lower() == page:
            return obj.read().image
    return None


_CAB_INDEX = None


def cab_index() -> dict:
    """CAB name -> bundle path over the dirs bullet textures live in; built once a run."""
    global _CAB_INDEX
    if _CAB_INDEX is None:
        _CAB_INDEX = {}
        for sub in ("artresource/item/bulletall", "artresource/item/bulletother", "bulletall"):
            d = os.path.join(BUNDLE_BASE, sub)
            for f in (os.listdir(d) if os.path.isdir(d) else []):
                p = os.path.join(d, f)
                try:
                    for cab in UnityPy.load(p).cabs:
                        _CAB_INDEX[cab.lower()] = p
                except Exception:
                    continue
    return _CAB_INDEX


def load_with_dependencies(path: str):
    """The bundle plus each dependency bundle cab_index() knows (a prefab's
    sprite or Spine page often lives in one, referenced by CAB name)."""
    env = UnityPy.load(path)
    deps = next((getattr(o.read(), "m_Dependencies", []) for o in env.objects
                 if o.type.name == "AssetBundle"), [])
    extra = [cab_index()[d.lower()] for d in deps if d.lower() in cab_index()]
    return UnityPy.load(path, *extra) if extra else env


def prefab_path(name: str):
    """item/<name> or chargo/<name> (either case), or None."""
    for src_dir in ("item", "chargo"):
        for variant in (name, name.lower()):
            path = os.path.join(BUNDLE_BASE, src_dir, variant)
            if os.path.exists(path):
                return src_dir, path
    return None, None


def extract_texture(bundle_path: str, target_name: str, lone_texture: bool = True) -> tuple:
    """
    Extract the bundle's sprite (see sprite_image), else its Spine page, else
    (when lone_texture) its best Texture2D.
    Returns (image, tex_name or "sprite") or (None, None).
    """
    try:
        env = UnityPy.load(bundle_path)
    except Exception as e:
        return None, f"load error: {e}"

    img = sprite_image(env, target_name)
    if img is not None:
        return img, "sprite"

    # A Spine bundle's atlas names its page texture: crop that one or nothing.
    # Its largest texture can be an effect sheet (the _doa planes: 512x512 cloud).
    page = atlas_page(env)
    if page is not None:
        return page_texture(env, page), page

    if not lone_texture:
        return None, None

    best_tex = None
    best_size = 0
    tex_name = None

    for obj in env.objects:
        if obj.type.name == "Texture2D":
            try:
                data = obj.read()
                size = data.m_Width * data.m_Height
                # Prefer the texture matching target name, or largest
                if data.m_Name.lower() == target_name.lower():
                    img = data.image
                    return img, data.m_Name
                if size > best_size:
                    best_size = size
                    best_tex = data
                    tex_name = data.m_Name
            except Exception:
                continue

    if best_tex is not None:
        try:
            return best_tex.image, tex_name
        except Exception as e:
            return None, f"decode error: {e}"

    return None, None


def extract_from_multiple_sources(name: str) -> tuple:
    """
    Try to extract a texture for the given skin name from multiple sources.
    Returns (image, source_info) or (None, error_info).
    """
    # Strategy 0: the Sprite named for the skin, from its item/chargo prefab
    # loaded with its dependency bundles: what the game draws. Before the
    # texture strategies, which take a prefab's own texture even when that is
    # a particle and the bullet sprite sits in a dependency.
    src_dir, src_path = prefab_path(name)
    if src_path:
        try:
            img = sprite_image(load_with_dependencies(src_path), name)
            if img is not None:
                return img, f"{src_dir}+deps: {src_path} (sprite)"
        except Exception:
            pass

    # Strategy 1: Try ALL directories, not just the first match.
    # Some bundles (item/) are prefab-only; the texture is elsewhere.
    for subdir in SEARCH_DIRS:
        path = os.path.join(BUNDLE_BASE, subdir, name)
        if not os.path.exists(path):
            path = os.path.join(BUNDLE_BASE, subdir, name.lower())
        if os.path.exists(path):
            # A chargo/ prefab with neither sprite nor atlas holds only its
            # effect textures (wave01, line09): the plane is drawn elsewhere.
            img, info = extract_texture(path, name, lone_texture=subdir != "chargo")
            if img is not None:
                return img, f"{subdir}: {path} ({info})"

    # Strategy 2: Try artresource texture bundles (may have different names)
    for subdir in ["artresource/item/bulletall", "artresource/item/bulletother"]:
        path = os.path.join(BUNDLE_BASE, subdir, name.lower())
        if os.path.exists(path):
            img, info = extract_texture(path, name)
            if img is not None:
                return img, f"artresource: {path} ({info})"

    # Strategy 3: Check atlas in item/chargo bundle for texture name,
    # then find that texture in artresource
    for src_dir in ["item", "chargo"]:
        src_path = os.path.join(BUNDLE_BASE, src_dir, name.lower())
        if not os.path.exists(src_path):
            src_path = os.path.join(BUNDLE_BASE, src_dir, name)
        if not os.path.exists(src_path):
            continue
        try:
            env = UnityPy.load(src_path)
            for obj in env.objects:
                if obj.type.name == "TextAsset":
                    data = obj.read()
                    if data.m_Name.endswith(".atlas"):
                        atlas_tex = data.m_Name.replace(".atlas", "")
                        for art_sub in ["artresource/item/bulletall",
                                        "artresource/item/bulletother"]:
                            art_path = os.path.join(
                                BUNDLE_BASE, art_sub, atlas_tex.lower()
                            )
                            if os.path.exists(art_path):
                                img, info = extract_texture(art_path, atlas_tex)
                                if img is not None:
                                    return img, f"atlas->artresource: {art_path}"
        except Exception:
            pass

    # Strategy 4: a Spine prefab whose atlas and page live in a dependency
    # bundle: that page, cropped here with that atlas (main() only sees the
    # prefab's own). Never the largest texture: no sprite beats a wrong one.
    src_dir, src_path = prefab_path(name)
    if src_path:
        try:
            env = load_with_dependencies(src_path)
            page = atlas_page(env)
            img = page_texture(env, page) if page else None
            if img is not None:
                return crop_first_frame(img, env_atlas(env)), f"combined: {src_path} (cropped)"
        except Exception:
            pass

    return None, "not found in any source"


def main():
    global BUNDLE_BASE, OUTPUT_DIR
    parser = argparse.ArgumentParser(description="Extract equip skin sprites from Unity bundles")
    parser.add_argument("--force", action="store_true", help="Re-extract all (ignore existing files)")
    parser.add_argument("--only", nargs="*", help="Extract only these names (for testing)")
    parser.add_argument("--bundles", help=f"AssetBundles dir (default {BUNDLE_BASE})")
    parser.add_argument("--skins", help="equip_skin_template.json (default: the repo's public/data copy)")
    parser.add_argument("--out", help=f"Output dir (default {OUTPUT_DIR})")
    args = parser.parse_args()

    BUNDLE_BASE = args.bundles or BUNDLE_BASE
    OUTPUT_DIR = args.out or OUTPUT_DIR

    # Load skin data
    script_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(script_dir)
    skin_path = args.skins or os.path.join(project_root, SKIN_JSON)

    with open(skin_path, encoding="utf-8") as f:
        skins = json.load(f)

    # Collect unique bullet_names
    bullet_names = set()
    for s in skins.values():
        if isinstance(s, dict) and s.get("bullet_name"):
            bullet_names.add(s["bullet_name"])

    if args.only:
        bullet_names = set(args.only) & bullet_names
        if not bullet_names:
            print(f"ERROR: None of {args.only} found in skin data")
            sys.exit(1)

    print(f"Total unique bullet_names to extract: {len(bullet_names)}")

    # Create output directory
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    # Track results
    stats = Counter()
    errors = []

    for i, name in enumerate(sorted(bullet_names), 1):
        out_path = os.path.join(OUTPUT_DIR, f"{name}.webp")

        # Skip if already extracted (unless --force)
        if not args.force and os.path.exists(out_path):
            stats["skipped"] += 1
            continue

        img, info = extract_from_multiple_sources(name)

        if img is not None:
            try:
                # Check if this is a sprite sheet — try to crop first frame
                # (a Sprite's image is already the drawn rect)
                atlas_text = (None if info.endswith(("(sprite)", "(cropped)"))
                              else get_atlas_from_bundle(name))
                if atlas_text:
                    original_size = img.size
                    img = crop_first_frame(img, atlas_text)
                    cropped = img.size != original_size

                # Save as WebP for consistency with other assets
                img.save(out_path, "WEBP", quality=90)
                stats["success"] += 1
                crop_info = " (cropped)" if atlas_text else ""
                if i % 50 == 0 or i <= 5:
                    print(f"  [{i}/{len(bullet_names)}] {name}: OK ({img.size[0]}x{img.size[1]}){crop_info}")
            except Exception as e:
                stats["save_error"] += 1
                errors.append(f"{name}: save error: {e}")
        else:
            stats["failed"] += 1
            errors.append(f"{name}: {info}")

        if i % 100 == 0:
            print(f"  Progress: {i}/{len(bullet_names)} | success={stats['success']} failed={stats['failed']} skipped={stats['skipped']}")

    # Summary
    print(f"\n{'='*50}")
    print(f"Extraction complete!")
    print(f"  Success:    {stats['success']}")
    print(f"  Skipped:    {stats['skipped']}")
    print(f"  Failed:     {stats['failed']}")
    print(f"  Save error: {stats['save_error']}")
    print(f"  Output dir: {OUTPUT_DIR}")

    # Printed, never written into OUTPUT_DIR: that folder is published as-is.
    if errors:
        print(f"\nErrors ({len(errors)}):")
        for e in errors:
            print(f"  {e}")


if __name__ == "__main__":
    main()
