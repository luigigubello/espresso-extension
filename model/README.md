# The neural network for altered logos

Espresso compares the logos of a login page with those of the services, cell by cell. This does not recognise a logo with other colours, other proportions, or a word next to it. For these there is a small neural network: 13 thin convolutions, 150 000 weights of one byte in all, run by [logo-net.ts](../src/shared/logo-net.ts) without any library.

**It does not know the services.** It learned to turn a picture of a logo into 64 numbers, close to each other when the logo is the same. So Espresso can use it on a logo that it has never seen, and a new service in [services/](../services/README.md) only needs its logo: no training.

## Check

```sh
./dev model-check                                     # every service
./dev model-check services/community/tea-bank.json    # one
```

It alters each logo in many ways and tells how many copies the network recognises, and which logos of other brands it takes for it. GitHub runs it on every pull request that changes a service. If it fails for a new service:

- **Logos of others look like it**: often the logo is very simple, such as a circle or a letter. A maintainer runs `./dev train --exam`, which trains nothing and adds them to the known look-alikes in `logo-net.json`: a mark closer to one of them gives no alarm.
- **It looks like a photo or a code**: the network finds all photos alike, so the extension does not use it for that logo. Export the service again with the real logo.
- If this happens with more and more services, train the network again.

“Few” copies recognised is not an error: it is normal for a long and thin logo. The other comparisons still work.

## Train

```sh
./dev train    # about 30 minutes, in a container without network
cp dist/model/logo-net.json model/logo-net.json
./dev check
```

Or start the workflow **Model** on GitHub, and download its artifact. Before the new file goes in a pull request:

1. Compare `dist/model/report.md` with the results below.
2. Try the extension on some genuine logins: there must be no new warning. The threshold is chosen again at each training, so the old tests do not count.

`./dev train --exam` examines the network in use again, without training. It also writes the known look-alikes again.

Nobody can read 150 000 weights in a review. For this reason:

- No workflow may commit them.
- The training uses only two public collections in the public domain (CC0), [gilbarbara/logos](https://github.com/gilbarbara/logos) and [Simple Icons](https://github.com/simple-icons/simple-icons), at a fixed commit (`Dockerfile`). It never learns from `services/`, where anyone can propose a file: a wrong logo would change the results of everybody.
- Accept new weights only from a maintainer, or train again from the same commit. Another computer gives similar results, not the same file.

| File | What it does |
| --- | --- |
| `pictures.py` | Draws the logos, alters them, and makes the same grid as `logo.ts` |
| `network.py` | The network, its training, and the format of `logo-net.json` |
| `train.py`, `check.py` | The two commands |
| `requirements.in` | The packages. After a change run `./dev lock-model` |

## Results of the network in use

1017 logos of brands never seen, with changes never seen. Threshold 0.77.

| Change | Network | Without it |
| --- | --- | --- |
| faded | 100% | 100% |
| gradient | 97% | 89% |
| shadow | 97% | 94% |
| noise | 100% | 100% |
| few colours | 93% | 94% |
| bold | 98% | 100% |
| slanted | 85% | 43% |
| perspective | 100% | 94% |
| wavy | 86% | 63% |
| hue (also in the training) | 99% | 24% |
| line across | 85% | 33% |
| **all** | **95%** | **76%** |

| Service | Altered copies recognised | Logos of others taken for it |
| --- | --- | --- |
| services/official/facebook.json | 96% | none |
| services/official/google.json | 65% | none |
| services/official/google.json | 71% | none |
| services/official/instagram.json | 76% | none |
| services/official/microsoft.json | 59% | none |
| services/official/netflix.json | 76% | none |
| services/official/spotify.json | 96% | none |
| services/official/tiktok.json | 61% | none |

Known look-alikes: AtomGit, GitCode, Groupon, JustGiving, Litecoin, National Rail, MainWP.

✓ No logo of others is taken for a service.

“Without it” is the comparison cell by cell of `logo.ts`. Espresso uses both, so a logo is found when either recognises it. The threshold lets one pair of different logos in 50 000 look the same.

The same network on logos cut from screenshots of pages, which are not in the repository and did not choose anything here:

| | Without it | With it |
| --- | --- | --- |
| Logos with changes never seen, except the hue | 55 of 98 | 85 of 98 |
| Logos with the changes of the training | 56 of 96 | 87 of 96 |
| Copies of whole pages | 65 of 77 | 71 of 77 |
| False alarms, on 102 marks of 35 genuine logins and 3135 logos of other brands | 0 | 0 |

Weak spots: words written before or around the logo, which make it tiny in the grid, and a very different version of the same logo.

## What was tried

To compare two networks, look at the share recognised when both have the same rate of false alarms, on the brands of the exam. Never choose with the screenshots above: the number would improve, not the network.

- Useful: thin layers with shortcuts instead of 4 large ones, batches with the logos still confused, colours that turn, more steps, an average of the last steps, the list of look-alikes.
- Useless: mixing the two comparisons in one number, several altered versions of each reference, whitening the 64 numbers, a threshold for each logo.
- A network 16 times larger recognised only 3 more of the 98 logos.
