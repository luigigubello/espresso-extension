# The neural network for altered logos

Espresso compares the logos of a login page with those of the services, cell by cell. This does not recognise a logo with other colours, other proportions, or a word next to it. For these there is a small neural network: 4 convolutions and 150 000 weights of one byte, run by [logo-net.ts](../src/shared/logo-net.ts) without any library.

**It does not know the services.** It learned to turn a picture of a logo into 64 numbers, close to each other when the logo is the same. So Espresso can use it on a logo that it has never seen, and a new service in [services/](../services/README.md) only needs its logo: no training.

## Check

```sh
./dev model-check                                     # every service
./dev model-check services/community/tea-bank.json    # one
```

It alters each logo in many ways and tells how many copies the network recognises, and which logos of other brands it takes for it. GitHub runs it on every pull request that changes a service. If it fails for a new service:

- **Logos of others look like it**: often the logo is very simple, such as a circle or a letter. Export the service again with the full logo, with the name.
- **It looks like a photo or a code**: the network finds all photos alike, so the extension does not use it for that logo. Export the service again with the real logo.
- If this happens with more and more services, train the network again.

“Few” copies recognised is not an error: it is normal for a long and thin logo. The other comparisons still work.

## Train

```sh
./dev train    # about 15 minutes, in a container without network
cp dist/model/logo-net.json model/logo-net.json
./dev check
```

Or start the workflow **Model** on GitHub, and download its artifact. Before the new file goes in a pull request:

1. Compare `dist/model/report.md` with the results below.
2. Try the extension on some genuine logins: there must be no new warning. The threshold is chosen again at each training, so the old tests do not count.

`./dev train --exam` examines the network in use again, without training: for example to choose the threshold again when a service fails the check.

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

1017 logos of brands never seen, with changes never seen. Threshold 0.81.

| Change | Network | Without it |
| --- | --- | --- |
| faded | 100% | 100% |
| gradient | 100% | 89% |
| shadow | 89% | 94% |
| noise | 100% | 100% |
| few colours | 91% | 94% |
| bold | 92% | 100% |
| slanted | 74% | 43% |
| perspective | 100% | 94% |
| wavy | 94% | 63% |
| hue | 66% | 24% |
| line across | 80% | 33% |
| **all** | **90%** | **76%** |

| Service | Altered copies recognised | Logos of others taken for it |
| --- | --- | --- |
| services/official/facebook.json | 90% | none |
| services/official/google.json | 43% | none |
| services/official/google.json | 75% | none |
| services/official/instagram.json | 59% | none |
| services/official/microsoft.json | 27% (few) | none |
| services/official/netflix.json | 51% | none |
| services/official/spotify.json | 71% | none |
| services/official/tiktok.json | 51% | none |

✓ No logo of others is taken for a service.

“Without it” is the comparison cell by cell of `logo.ts`. Espresso uses both, so a logo is found when either recognises it.

The same network on logos cut from screenshots of pages, which are not in the repository:

- no false alarm on 102 marks from 35 genuine logins, and on 3135 logos of other brands;
- of 98 logos of the services with changes never seen, 77 are recognised, 55 without it; of 112 with the changes of the training, 88 and 61; of 77 copies of whole pages, 71 and 65.

A word written *before* the logo is still a weak spot, and so is a very different version of the same logo.
