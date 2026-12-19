### 🔧 CI/CD

- **docker**: The image no longer ships npm, Corepack, Yarn or the pnpm copy used during the build, since the server never runs a package manager. Image scanners stop reporting the advisories of those tools and the image is about 30 MB smaller.
- **docker**: The image installs the Alpine package updates released after its Node base image was built.
