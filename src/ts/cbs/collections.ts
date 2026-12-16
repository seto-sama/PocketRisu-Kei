import type { CBSRegistry } from '../cbs.ts'

export function registerCollectionCommands({ registerReusable, makeArray, parseArray, parseDict }: CBSRegistry) {
    registerReusable({
        name: 'arrayelement',
        hint: 'Returns the array element at the specified index, or null.',
        callback: (str, matcherArg, args, _vars) => {
            const element = parseArray(args[0]).at(Number(args[1])) ?? 'null'
            return typeof element === 'object' ? JSON.stringify(element) : String(element)
        },
        alias: [],
        description:
            'Retrieves the element at the specified index from a JSON array. Uses 0-based indexing. Returns "null" if index is out of bounds.\n\nUsage:: {{arrayelement::["a","b","c"]::1}} → b',
    })

    registerReusable({
        name: 'dictelement',
        hint: 'Returns the object value for a key, or null.',
        callback: (str, matcherArg, args, _vars) => {
            const element = parseDict(args[0])[args[1]] ?? 'null'
            return typeof element === 'object' ? JSON.stringify(element) : String(element)
        },
        alias: ['objectelement'],
        description:
            'Retrieves the value associated with a key from a JSON object/dictionary. Returns "null" if key doesn\'t exist.\n\nUsage:: {{dictelement::{"name":"John"}::name}} → John',
    })

    registerReusable({
        name: 'objectassert',
        hint: 'Sets a property when its current value is falsy and returns the object as JSON.',
        callback: (str, matcherArg, args, _vars) => {
            const dict = parseDict(args[0])
            if (!dict[args[1]]) {
                dict[args[1]] = args[2]
            }
            return JSON.stringify(dict)
        },
        alias: ['dictassert', 'object_assert'],
        description:
            'Sets a property in a JSON object only if the property doesn\'t already exist. Returns the modified object as JSON. Used for default values.\n\nUsage:: {{objectassert::{"a":1}::b::2}} → {"a":1,"b":2}',
    })

    registerReusable({
        name: 'element',
        hint: 'Traverses JSON by keys or indices, returning null if traversal fails.',
        callback: (str, matcherArg, args, _vars) => {
            try {
                const agmts = args.slice(1)
                let current = args[0]
                for (const arg of agmts) {
                    const parsed = JSON.parse(current)
                    if (parsed === null || (typeof parsed !== 'object' && !Array.isArray(parsed))) {
                        return 'null'
                    }
                    current = parsed[arg]
                    if (!current) {
                        return 'null'
                    }
                }
                return current
            } catch {
                return 'null'
            }
        },
        alias: ['ele'],
        description:
            'Retrieves a deeply nested element from a JSON structure using multiple keys/indices. Traverses the object path step by step. Returns "null" if any step fails.\n\nUsage:: {{element::{"user":{"name":"John"}}::user::name}} → John',
    })

    registerReusable({
        name: 'arrayshift',
        hint: 'Removes the first element from a JSON array.',
        callback: (str, matcherArg, args, _vars) => {
            const arr = parseArray(args[0])
            arr.shift()
            return makeArray(arr)
        },
        alias: [],
        description:
            'Removes and discards the first element from a JSON array. Returns the modified array without the first element.\n\nUsage:: {{arrayshift::["a","b","c"]}} → ["b","c"]',
    })

    registerReusable({
        name: 'arraypop',
        hint: 'Removes the last element from a JSON array.',
        callback: (str, matcherArg, args, _vars) => {
            const arr = parseArray(args[0])
            arr.pop()
            return makeArray(arr)
        },
        alias: [],
        description:
            'Removes and discards the last element from a JSON array. Returns the modified array without the last element.\n\nUsage:: {{arraypop::["a","b","c"]}} → ["a","b"]',
    })

    registerReusable({
        name: 'arraypush',
        hint: 'Appends an element to a JSON array.',
        callback: (str, matcherArg, args, _vars) => {
            const arr = parseArray(args[0])
            arr.push(args[1])
            return makeArray(arr)
        },
        alias: [],
        description:
            'Adds a new element to the end of a JSON array. Returns the modified array with the new element appended.\n\nUsage:: {{arraypush::["a","b"]::c}} → ["a","b","c"]',
    })

    registerReusable({
        name: 'arraysplice',
        hint: 'Removes array elements at an index and inserts a replacement.',
        callback: (str, matcherArg, args, _vars) => {
            const arr = parseArray(args[0])
            arr.splice(Number(args[1]), Number(args[2]), args[3])
            return makeArray(arr)
        },
        alias: [],
        description:
            'Modifies an array by removing elements and optionally inserting new ones at a specific index. Parameters: array, startIndex, deleteCount, newElement.\n\nUsage:: {{arraysplice::["a","b","c"]::1::1::x}} → ["a","x","c"]',
    })

    registerReusable({
        name: 'arrayassert',
        hint: 'Sets an array element only when its index is beyond the current end.',
        callback: (str, matcherArg, args, _vars) => {
            const arr = parseArray(args[0])
            const index = Number(args[1])
            if (index >= arr.length) {
                arr[index] = args[2]
            }
            return makeArray(arr)
        },
        alias: [],
        description:
            'Sets an array element at the specified index only if the index is currently out of bounds (extends array). Fills gaps with undefined.\n\nUsage:: {{arrayassert::["a"]::5::b}} → array with element "b" at index 5',
    })

    registerReusable({
        name: 'makearray',
        hint: 'Creates a JSON array from the provided arguments.',
        callback: (str, matcherArg, args, _vars) => {
            return makeArray(args)
        },
        alias: ['array', 'a'],
        description:
            'Creates a JSON array from the provided arguments. Each argument becomes an array element. Variable number of arguments supported.\n\nUsage:: {{makearray::a::b::c}} → ["a","b","c"]',
    })

    registerReusable({
        name: 'makedict',
        hint: 'Creates a JSON object from key=value arguments.',
        callback: (str, matcherArg, args, _vars) => {
            const out = {}
            for (let i = 0; i < args.length; i++) {
                const current = args[i]
                const firstEqual = current.indexOf('=')
                if (firstEqual === -1) {
                    continue
                }
                const key = current.substring(0, firstEqual)
                const value = current.substring(firstEqual + 1)
                out[key] = value ?? 'null'
            }
            return JSON.stringify(out)
        },
        alias: ['dict', 'd', 'makeobject', 'object', 'o'],
        description:
            'Creates a JSON object from key=value pair arguments. Each argument should be in "key=value" format. Invalid pairs are ignored.\n\nUsage:: {{makedict::name=John::age=25}} → {"name":"John","age":"25"}',
    })
}

export function registerRangeCommands({ registerReusable, makeArray, parseArray }: CBSRegistry) {
    registerReusable({
        name: 'range',
        hint: 'Returns a JSON array of numbers from the start up to, but not including, the end.',
        callback: (str, matcherArg, args, _vars) => {
            const arr = parseArray(args[0])
            const start = arr.length > 1 ? Number(arr[0]) : 0
            const end = arr.length > 1 ? Number(arr[1]) : Number(arr[0])
            const step = arr.length > 2 ? Number(arr[2]) : 1
            const out: string[] = []

            for (let i = start; i < end; i += step) {
                out.push(i.toString())
            }

            return makeArray(out)
        },
        alias: [],
        description:
            'Creates a JSON array of sequential numbers. Single argument: 0 to N-1. Two arguments: start to end-1. Three arguments: start to end-1 with step.\n\nUsage:: {{range::[5]}} → [0,1,2,3,4] or {{range::[2,8,2]}} → [2,4,6]',
    })
}

export function registerAggregateCommands({ registerReusable, makeArray, parseArray }: CBSRegistry) {
    registerReusable({
        name: 'filter',
        hint: 'Filters a JSON array to remove empty items, duplicates, or both.',
        callback: (str, matcherArg, args, _vars) => {
            const array = parseArray(args[0])
            const filterTypes = ['all', 'nonempty', 'unique']
            let filterType = filterTypes.indexOf(args[1])
            if (filterType === -1) {
                filterType = 0
            }
            return makeArray(
                array.filter((f, i) => {
                    switch (filterType) {
                        case 0:
                            return f !== '' && i === array.indexOf(f)
                        case 1:
                            return f !== ''
                        case 2:
                            return i === array.indexOf(f)
                    }
                }),
            )
        },
        alias: [],
        description:
            'Filters a JSON array based on the specified filter type. "all": removes empty and duplicates, "nonempty": removes empty only, "unique": removes duplicates only.\n\nUsage:: {{filter::["a","","a"]::unique}} → ["a",""]',
    })

    registerReusable({
        name: 'all',
        hint: 'Returns 1 if every supplied value is 1; accepts an array or separate values.',
        callback: (str, matcherArg, args, _vars) => {
            const array = args.length > 1 ? args : parseArray(args[0])
            const all = array.every(f => {
                return f === '1'
            })
            return all ? '1' : '0'
        },
        alias: [],
        description:
            'Returns "1" only if all provided values are "1", otherwise returns "0". Can take array as first argument or multiple arguments. Logical AND of all values.\n\nUsage:: {{all::1::1::1}} → 1',
    })

    registerReusable({
        name: 'any',
        hint: 'Returns 1 if any supplied value is 1; accepts an array or separate values.',
        callback: (str, matcherArg, args, _vars) => {
            const array = args.length > 1 ? args : parseArray(args[0])
            const any = array.some(f => {
                return f === '1'
            })
            return any ? '1' : '0'
        },
        alias: [],
        description:
            'Returns "1" if any provided value is "1", otherwise returns "0". Can take array as first argument or multiple arguments. Logical OR of all values.\n\nUsage:: {{any::0::1::0}} → 1',
    })

    registerReusable({
        name: 'min',
        hint: 'Returns the smallest supplied number; non-numeric values count as zero.',
        callback: (str, matcherArg, args, _vars) => {
            const val = args.length > 1 ? args : parseArray(args[0])
            return Math.min(
                ...val.map(f => {
                    const num = Number(f)
                    if (isNaN(num)) {
                        return 0
                    }
                    return num
                }),
            ).toString()
        },
        alias: [],
        description:
            'Returns the smallest numeric value from the provided values. Can take array as first argument or multiple arguments. Non-numeric values treated as 0.\n\nUsage:: {{min::5::2::8}} → 2',
    })

    registerReusable({
        name: 'max',
        hint: 'Returns the largest supplied number; non-numeric values count as zero.',
        callback: (str, matcherArg, args, _vars) => {
            const val = args.length > 1 ? args : parseArray(args[0])
            return Math.max(
                ...val.map(f => {
                    const num = Number(f)
                    if (isNaN(num)) {
                        return 0
                    }
                    return num
                }),
            ).toString()
        },
        alias: [],
        description:
            'Returns the largest numeric value from the provided values. Can take array as first argument or multiple arguments. Non-numeric values treated as 0.\n\nUsage:: {{max::5::2::8}} → 8',
    })

    registerReusable({
        name: 'sum',
        hint: 'Returns the sum of supplied numbers; non-numeric values count as zero.',
        callback: (str, matcherArg, args, _vars) => {
            const val = args.length > 1 ? args : parseArray(args[0])
            return val
                .map(f => {
                    const num = Number(f)
                    if (isNaN(num)) {
                        return 0
                    }
                    return num
                })
                .reduce((a, b) => a + b, 0)
                .toString()
        },
        alias: [],
        description:
            'Returns the sum of all numeric values provided. Can take array as first argument or multiple arguments. Non-numeric values treated as 0.\n\nUsage:: {{sum::1::2::3}} → 6',
    })

    registerReusable({
        name: 'average',
        hint: 'Returns the mean of supplied numbers; non-numeric values count as zero.',
        callback: (str, matcherArg, args, _vars) => {
            const val = args.length > 1 ? args : parseArray(args[0])
            const sum = val
                .map(f => {
                    const num = Number(f)
                    if (isNaN(num)) {
                        return 0
                    }
                    return num
                })
                .reduce((a, b) => a + b, 0)
            return (sum / val.length).toString()
        },
        alias: [],
        description:
            'Returns the arithmetic mean of all numeric values provided. Can take array as first argument or multiple arguments. Non-numeric values treated as 0.\n\nUsage:: {{average::2::4::6}} → 4',
    })
}
