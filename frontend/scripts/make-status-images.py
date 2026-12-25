# Generates the 1080x1920 WhatsApp status pictures in public/status from the
# landing artwork. Run from frontend/: python scripts/make-status-images.py
# (needs Pillow and the Windows Georgia and Segoe UI fonts).
from PIL import Image, ImageDraw, ImageFont, ImageFilter
W, H = 1080, 1920
GREEN = (41, 79, 59); CREAM = (247, 243, 232); LIME = (216, 243, 107); INK = (23, 32, 25)
F = "C:/Windows/Fonts/"
serif = lambda s: ImageFont.truetype(F + "georgia.ttf", s)
sans_b = lambda s: ImageFont.truetype(F + "segoeuib.ttf", s)
sans = lambda s: ImageFont.truetype(F + "segoeui.ttf", s)
logo = Image.open("public/brand/clipweave-mark.png").convert("RGBA")


def save_status(image, destination):
    # Keep generated downloads within the frontend's 300 KB image budget.
    from io import BytesIO
    for quality in range(86, 29, -4):
        output = BytesIO()
        image.save(output, "JPEG", quality=quality, optimize=True, progressive=True)
        if output.tell() <= 300_000:
            with open(destination, "wb") as target:
                target.write(output.getvalue())
            return
    raise ValueError(f"Cannot fit {destination} within 300 KB")

def cover(img, w, h):
    r = max(w / img.width, h / img.height)
    img = img.resize((round(img.width * r), round(img.height * r)), Image.LANCZOS)
    x = (img.width - w) // 2; y = (img.height - h) // 2
    return img.crop((x, y, x + w, y + h))

def wrap(draw, text, font, width):
    lines, line = [], ""
    for word in text.split():
        test = (line + " " + word).strip()
        if draw.textlength(test, font=font) <= width: line = test
        else: lines.append(line); line = word
    lines.append(line); return lines

def make_workflow(src, out, kicker, headline, steps):
    base = Image.new("RGB", (W, H), GREEN)
    photo = cover(Image.open(src).convert("RGB"), W, 920)
    base.paste(photo, (0, 0))
    fade = Image.new("RGBA", (W, 220), (0, 0, 0, 0)); fd = ImageDraw.Draw(fade)
    for i in range(220): fd.line([(0, i), (W, i)], fill=GREEN + (int(255 * (i / 219) ** 1.5),))
    base.paste(fade, (0, 700), fade)
    d = ImageDraw.Draw(base)
    chip = Image.new("RGBA", (330, 96), (0, 0, 0, 0)); cd = ImageDraw.Draw(chip)
    cd.rounded_rectangle([0, 0, 329, 95], 48, fill=CREAM + (240,))
    logo_small = logo.resize((60, 60), Image.LANCZOS)
    chip.paste(logo_small, (22, 18), logo_small)
    cd.text((96, 47), "ClipWeave", font=sans_b(44), fill=INK, anchor="lm")
    base.paste(chip, (60, 70), chip)
    d.text((80, 965), kicker.upper(), font=sans_b(32), fill=LIME)
    headline_y = 1020
    for line in wrap(d, headline, serif(62), W - 160):
        d.text((80, headline_y), line, font=serif(62), fill=CREAM)
        headline_y += 72
    y = headline_y + 30
    for number, label in steps:
        d.rounded_rectangle([80, y, W - 80, y + 126], 24, fill=(36, 72, 54), outline=(112, 145, 99), width=2)
        d.ellipse([104, y + 27, 174, y + 97], fill=LIME)
        d.text((139, y + 62), number, font=sans_b(33), fill=INK, anchor="mm")
        d.text((202, y + 62), label, font=sans_b(36), fill=CREAM, anchor="lm")
        y += 145
    d.rounded_rectangle([80, H - 160, W - 80, H - 70], 45, fill=LIME)
    d.text((W // 2, H - 115), "clipweave.xyz", font=sans_b(44), fill=INK, anchor="mm")
    save_status(base, out)

def make(src, out, kicker, headline, sub):
    base = Image.new("RGB", (W, H), GREEN)
    photo = cover(Image.open(src).convert("RGB"), W, 1180)
    base.paste(photo, (0, 0))
    # soft fade from photo into the green panel
    fade = Image.new("RGBA", (W, 260), (0, 0, 0, 0)); fd = ImageDraw.Draw(fade)
    for i in range(260): fd.line([(0, i), (W, i)], fill=GREEN + (int(255 * (i / 259) ** 1.6),))
    base.paste(fade, (0, 1180 - 260), fade)
    d = ImageDraw.Draw(base)
    # brand chip top-left
    chip = Image.new("RGBA", (330, 96), (0, 0, 0, 0)); cd = ImageDraw.Draw(chip)
    cd.rounded_rectangle([0, 0, 329, 95], 48, fill=CREAM + (240,))
    chip.paste(logo.resize((60, 60), Image.LANCZOS), (22, 18), logo.resize((60, 60), Image.LANCZOS))
    cd.text((96, 47), "ClipWeave", font=sans_b(44), fill=INK, anchor="lm")
    base.paste(chip, (60, 70), chip)
    y = 1190
    d.text((80, y), kicker.upper(), font=sans_b(34), fill=LIME); y += 70
    for line in wrap(d, headline, serif(92), W - 160):
        d.text((80, y), line, font=serif(92), fill=CREAM); y += 104
    y += 24
    for line in wrap(d, sub, sans(42), W - 160):
        d.text((80, y), line, font=sans(42), fill=(222, 230, 214)); y += 58
    d.rounded_rectangle([80, H - 190, W - 80, H - 90], 50, fill=LIME)
    d.text((W // 2, H - 140), "clipweave.xyz", font=sans_b(46), fill=INK, anchor="mm")
    save_status(base, out)

make("public/status/backgrounds/story-to-film.webp", "public/status/story-to-film.jpg",
     "Made with ClipWeave", "Your story, turned into a film.", "Paste a story, add your characters, and get cinematic clips.")
make("public/status/backgrounds/same-characters.webp", "public/status/same-characters.jpg",
     "Consistent characters", "Same face in every scene.", "Upload your characters once. ClipWeave keeps them consistent from clip to clip.")
make("public/status/backgrounds/no-editing.webp", "public/status/no-editing.jpg",
     "No editing skills needed", "No editor. No complicated prompts.", "Review short clips, approve them, and get one finished video.")
make("public/status/backgrounds/join-me.webp", "public/status/join-me.jpg",
     "Join me on ClipWeave", "Tell your story on screen.", "Turn your ideas into short films, one clip at a time.")
make("public/status/backgrounds/plan-scenes.webp", "public/status/plan-scenes.jpg",
     "Plan every moment", "Shape the story scene by scene.", "Choose each moment before you pay to make it.")
make("public/status/backgrounds/references.webp", "public/status/references.jpg",
     "Bring your references", "Your people and places stay familiar.", "Keep the images that make your story feel like yours.")
make("public/status/backgrounds/review-clips.webp", "public/status/review-clips.jpg",
     "Review before the final cut", "Approve each clip. Then make the film.", "Keep the moments you love and fix only what needs work.")
make("public/status/backgrounds/story-world.webp", "public/status/story-world.jpg",
     "Stories can go anywhere", "A world worth bringing to screen.", "Start with an idea. ClipWeave helps you shape it into cinematic moments.")
make_workflow("public/status/backgrounds/workflow.webp", "public/status/how-it-works.jpg",
              "How it works", "From idea to finished film.",
              [("1", "Write your story"), ("2", "Add your references"), ("3", "Review clips, then merge")])
make_workflow("public/status/backgrounds/reference-flow.webp", "public/status/reference-flow.jpg",
              "Keep the story familiar", "References make every scene feel connected.",
              [("1", "Choose people and places"), ("2", "Use them in every clip"), ("3", "Keep the story familiar")])
make_workflow("public/status/backgrounds/fix-one-clip.webp", "public/status/fix-one-clip.jpg",
              "Fix one moment", "Change one clip. Keep the rest.",
              [("1", "Choose the clip"), ("2", "Describe the change"), ("3", "Continue from there")])
make_workflow("public/status/backgrounds/merge-clips.webp", "public/status/merge-clips.jpg",
              "Finish in one place", "Approved clips become your film.",
              [("1", "Review each moment"), ("2", "Approve the clips you love"), ("3", "Merge one finished video")])
print("ok")
