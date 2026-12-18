"""Build the local Lambda artifact without accessing an AWS account."""

import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    root = Path(__file__).resolve().parent.parent
    output = root / ".aws-sam"
    output.mkdir(exist_ok=True)
    artifact = output / "warmconnect-code.zip"
    with TemporaryDirectory(prefix="warmconnect-", dir=output) as temporary:
        work = Path(temporary)
        code = work / "code"
        subprocess.run(
            [
                sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                "--no-compile", "--only-binary=:all:", "--platform", "manylinux2014_x86_64",
                "--implementation", "cp", "--python-version", "3.13",
                "--abi", "cp313", "--target", str(code),
                "-r", str(root / "backend" / "requirements.txt"),
            ],
            check=True,
        )
        for source in (root / "backend").rglob("*.py"):
            destination = code / source.relative_to(root)
            destination.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(source, destination)

        pending = work / "package.zip"
        with ZipFile(pending, "w", compression=ZIP_DEFLATED, compresslevel=6) as package:
            for file in sorted(code.rglob("*")):
                if file.is_file():
                    entry = ZipInfo(file.relative_to(code).as_posix())
                    entry.create_system = 3
                    entry.external_attr = 0o100644 << 16
                    package.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=6)
        pending.replace(artifact)
    print(artifact)


if __name__ == "__main__":
    main()
