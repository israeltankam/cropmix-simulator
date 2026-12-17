# Cropmix Simulator

Explore how spatial organisation in varietal mixtures affects vector-borne plant epidemics.

**Author:** Dr. Israël Tankam C. (INRAE, Cambridge)  
**Python package:** [Cropmix 0.2.0](https://pypi.org/project/cropmix/)  
**Model and documentation:** [Cropmix on GitHub](https://github.com/israeltankam/cropmix)

## Publish on GitHub Pages (Windows)

1. Extract the ZIP into your local Documents/GitHub folder. The archive contains the directory `cropmix-simulator`.
2. Open that directory and double-click **PUBLISH_CROPMIX.bat**.
3. If prompted, install Git and GitHub CLI via Windows Package Manager. Sign in to your GitHub account using the official browser authorization flow.
4. Check the GitHub username and repository shown, then type **PUBLISH** to confirm public publication.

The publisher creates a dedicated public repository named `cropmix-simulator`, commits its source and prebuilt assets, enables GitHub Pages with GitHub Actions, triggers the workflow, waits for its result, prints the public URL and opens it. The expected address for the author is:

<https://israeltankam.github.io/cropmix-simulator/>

GitHub must authorize repository and workflow access. No API key, Python installation, server, paid plan or manually run build is required. The Windows launcher uses process-scoped PowerShell execution policy for this script only. The script never changes global Git settings, modifies the Python package repository or force-pushes. Its public-repository confirmation prevents accidental disclosure.

The browser needs an Internet connection to load the first page. All required Python, NumPy and WebAssembly assets are bundled and served with the site.

### Updates and troubleshooting

- Edit the files in the dedicated local repository, then rerun the publisher. A clean update preserves Git history and triggers a new validated deployment. Keep the local clone for future releases.
- If the repository name is already in use with unrelated content, the script stops. Use the existing clone only if it belongs to this simulator. A different name can be supplied from PowerShell: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/publish.ps1 -Repository cropmix-simulator-web`.
- If GitHub Pages cannot be configured automatically, open the repository's **Settings > Pages**, choose **GitHub Actions** as the source, then rerun the publisher. If GitHub has disabled Actions, enable them for this repository.
- The deployment workflow is also available under **Actions > Deploy Cropmix to GitHub Pages > Run workflow** on the main branch.
- If Windows Package Manager is unavailable, install [Git for Windows](https://git-scm.com/download/win) and [GitHub CLI](https://cli.github.com/) manually, then launch again.
- If GitHub authorization fails, run `gh auth login --hostname github.com --web --git-protocol https --scopes repo,workflow` in a terminal and retry.
- To run the prebuilt site locally, use `python -m http.server 8000 --directory dist` from the project directory and open <http://localhost:8000/>. Opening index.html directly via a file URL does not support worker requests.
- **BUILD_LOCAL.bat** is optional. It requires Node.js and Python, runs the test suite, generates content-addressed bundles and checks all public assets. GitHub performs the same steps before publishing.

## Simulation

- Square fields up to 100 × 100 and rectangular or irregular planting masks up to 1,600 active sites.
- Canonical balanced planting patterns, manual cultivar layouts, variable brush size, arbitrary proportions and monocultures.
- Dispersal scale, vector abundance, initial infection, season duration, spacing, plant and vector rates, cultivar yield coefficients and reproducible seeds.
- Spatial states and infection probabilities, trajectories, incidence, uncertainty and harvest yield.
- CSV and complete JSON export. Saved field designs and cultivar names are kept in the user's browser.

Cropmix uses exponential movement, semi-persistent transmission and constant vector abundance per site. The initial display presents a seeded example simulation. Results describe stochastic realisations for the chosen parameters. Harvest yield is calculated from variety and infection status at harvest.

## Implementation and verification

The simulator imports the pinned Cropmix 0.2.0 Python wheel in a Pyodide worker. The browser adapter limits imports to the spatial model, replaces Numba's compilation step with an ahead-of-time WebAssembly build of the Cropmix publication SSA event loop, and uses the original package's field, cultivar, kernel and system components. Its NumPy FFT convolution supplies the structured-kernel preparation where needed. These browser compatibility adaptations are contained in the source files.

- `dist/`: editable and deployable static source, data and bundled runtime.
- `engine/compile.py`: generates and compiles the corresponding SSA C source using Zig 0.13.0; the source wheel, generated C and support C are included. Run from the repository root with the Zig executable as the argument.
- `engine/prepare_sizes.py`: regenerates canonical maps and standard movement kernels with native Cropmix; requires native dependencies and the dist directory on PYTHONPATH.
- `engine/prepare_release.py`: regenerates content-addressed runtime assets.
- `tests/`: regression fixtures produced by independent native package runs and executable browser-runtime checks.
- `scripts/verify_release.py`: verifies runtime hashes and paths, mixture proportions, and excludes archived research data from the public build.

The supplied default parameter and reference test fixtures are deterministic synthetic model examples. Unpublished research comparison tables and private project files are excluded.

## Licence

The simulator and Cropmix browser adaptations are distributed under the GNU General Public License, version 3 (see [LICENSE](LICENSE)). The original Cropmix package is distributed under its accompanying licence. Bundled Pyodide, NumPy and Inter have their respective licences (see `dist/python` and `dist/assets`, including NumPy's wheel metadata). Corresponding source for the Cropmix adapter and the compiled event engine is included in this repository. Upstream package source is also available from the linked Cropmix repository. The simulator is provided without warranty.
