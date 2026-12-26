# After each build: one image with the bootloader, the partitions and the app, to flash at 0x0 from a browser
# (https://espressif.github.io/esptool-js/) or with `esptool.py write_flash 0x0 <file>`. It lands beside firmware.bin
# as openhealth-ecg-<board>.bin.
Import("env")  # noqa: F821  (PlatformIO's SCons)


def merge(source, target, env):
    out = env.subst("$BUILD_DIR/openhealth-ecg-${PIOENV}.bin")
    images = []
    for offset, image in env.get("FLASH_EXTRA_IMAGES", []):
        images += [offset, env.subst(image)]
    images += [env.subst("$ESP32_APP_OFFSET"), str(target[0])]
    env.Execute(" ".join([
        '"$PYTHONEXE"', '"$OBJCOPY"',
        "--chip", env.BoardConfig().get("build.mcu"),
        "merge_bin", "-o", f'"{out}"',
        "--flash_mode", "dio", "--flash_size", env.BoardConfig().get("upload.flash_size", "4MB"),
        *[f'"{i}"' for i in images],
    ]))


env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", merge)  # noqa: F821
